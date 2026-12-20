package com.nova.chat;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.GameProfile;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFuture;
import io.netty.channel.ChannelHandler;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInboundHandlerAdapter;
import io.netty.handler.timeout.ReadTimeoutHandler;
import java.lang.reflect.Field;
import java.net.InetSocketAddress;
import java.net.SocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.players.PlayerList;

/**
 * Shares the Minecraft port. Every new connection is checked for our greeting; ordinary players
 * pass straight through untouched, launcher connections are taken over.
 *
 * Everything that changes chat state runs on the server thread.
 */
final class ChatGateway {
    private static final byte[] MAGIC = "NOVACHAT1\n".getBytes(StandardCharsets.US_ASCII);
    private static final int HISTORY = 100;
    private static final int MAX_SIGNED_IN = 40;
    private static final int PER_PLAYER = 2;
    private static final int MAX_PENDING = 16;
    private static final int PENDING_PER_ADDRESS = 3;

    final MinecraftServer server;
    final KeyPair keys;
    /** Asking Mojang blocks, so it happens here and not on a network or server thread. */
    final ExecutorService auth = new ThreadPoolExecutor(2, 2, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32), task -> {
        Thread t = new Thread(task, "Nova Chat sign-in");
        t.setDaemon(true);
        return t;
    });

    private final Set<ChatSession> sessions = new LinkedHashSet<>();
    private final ArrayDeque<JsonObject> history = new ArrayDeque<>();
    private final Map<UUID, Bucket> buckets = new HashMap<>();
    private final AtomicInteger pending = new AtomicInteger();
    private final Map<String, Integer> pendingByAddress = new ConcurrentHashMap<>();
    private final List<Channel> listeners = new ArrayList<>();
    private volatile boolean closed;
    private final Graveyard graveyard;
    private final BountyDesk desk;
    private final Map<UUID, Bucket> lookups = new HashMap<>();

    ChatGateway(MinecraftServer server, Graveyard graveyard, BountyBoard bounties) throws Exception {
        this.server = server;
        this.graveyard = graveyard;
        desk = new BountyDesk(server, bounties);
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keys = generator.generateKeyPair();
    }

    /** Put ourselves in front of the server's listening sockets. */
    void install() throws Exception {
        Object connections = server.getConnection();
        Field field = connections.getClass().getDeclaredField("channels");
        field.setAccessible(true);
        ChannelHandler acceptor = new Acceptor();
        synchronized (field.get(connections)) {
            for (Object future : (List<?>) field.get(connections)) {
                Channel listening = ((ChannelFuture) future).channel();
                listening.pipeline().addFirst("novachat_acceptor", acceptor);
                listeners.add(listening);
            }
        }
        if (listeners.isEmpty()) throw new IllegalStateException("The server isn't listening on the network");
    }

    void close() {
        closed = true;
        for (Channel listening : listeners) {
            if (listening.pipeline().get("novachat_acceptor") != null) listening.pipeline().remove("novachat_acceptor");
        }
        for (ChatSession session : new ArrayList<>(sessions)) session.bye("The server is shutting down.", false);
        sessions.clear();
        auth.shutdownNow();
    }

    // ───────────── connections ─────────────

    @ChannelHandler.Sharable
    private final class Acceptor extends ChannelInboundHandlerAdapter {
        @Override
        public void channelRead(ChannelHandlerContext ctx, Object msg) {
            if (msg instanceof Channel child) child.pipeline().addFirst("novachat_sniffer", new Sniffer());
            ctx.fireChannelRead(msg);
        }
    }

    /** Reads just far enough to know whether this is a launcher. */
    private final class Sniffer extends ChannelInboundHandlerAdapter {
        private ByteBuf held;

        @Override
        public void channelRead(ChannelHandlerContext ctx, Object msg) {
            if (!(msg instanceof ByteBuf in)) {
                ctx.fireChannelRead(msg);
                return;
            }
            if (held == null) {
                held = in;
            } else {
                held = Unpooled.wrappedBuffer(held, in);
            }
            int have = Math.min(held.readableBytes(), MAGIC.length);
            for (int i = 0; i < have; i++) {
                if (held.getByte(held.readerIndex() + i) != MAGIC[i]) { // a Minecraft client: step aside
                    ByteBuf all = held;
                    held = null;
                    ctx.pipeline().remove(this);
                    ctx.fireChannelRead(all);
                    return;
                }
            }
            if (have < MAGIC.length) return;

            ByteBuf rest = held.skipBytes(MAGIC.length);
            held = null;
            takeOver(ctx, rest);
        }

        private void takeOver(ChannelHandlerContext ctx, ByteBuf rest) {
            String address = addressOf(ctx.channel());
            if (closed || pending.get() >= MAX_PENDING || pendingByAddress.getOrDefault(address, 0) >= PENDING_PER_ADDRESS) {
                rest.release();
                ctx.close();
                return;
            }
            // take out all of Minecraft's handlers: from here on this socket is ours
            for (String name : ctx.pipeline().names()) {
                ChannelHandler handler = ctx.pipeline().get(name);
                if (handler != null && handler != this) ctx.pipeline().remove(handler);
            }
            ctx.pipeline().addLast("novachat_timeout", new ReadTimeoutHandler(90));
            ctx.pipeline().addLast("novachat_frames", ChatSession.frames(8192));
            ctx.pipeline().addLast("novachat_session", new ChatSession(ChatGateway.this, address));
            ctx.pipeline().remove(this);
            if (rest.isReadable()) ctx.fireChannelRead(rest);
            else rest.release();
        }

        @Override
        public void handlerRemoved(ChannelHandlerContext ctx) {
            if (held != null) held.release();
            held = null;
        }
    }

    private static String addressOf(Channel channel) {
        SocketAddress remote = channel.remoteAddress();
        return remote instanceof InetSocketAddress inet && inet.getAddress() != null
                ? inet.getAddress().getHostAddress() : String.valueOf(remote);
    }

    void pendingStarted(String address) {
        pending.incrementAndGet();
        pendingByAddress.merge(address, 1, Integer::sum);
    }

    void pendingEnded(String address) {
        pending.decrementAndGet();
        pendingByAddress.computeIfPresent(address, (k, n) -> n > 1 ? n - 1 : null);
    }

    // ───────────── signed-in launchers (server thread) ─────────────

    /** Why this person may not chat, or null if they may. The same lists that keep people out of the game. */
    String refusal(GameProfile profile, SocketAddress address) {
        PlayerList players = server.getPlayerList();
        if (players.getBans().isBanned(profile)) return "You are banned from this server.";
        if (players.getIpBans().isBanned(address)) return "Your IP address is banned from this server.";
        if (!players.isWhiteListed(profile)) return "You are not on this server's whitelist.";
        return null;
    }

    void join(ChatSession session) {
        if (closed || !session.isOpen()) return;
        String refused = refusal(session.profile, session.remote());
        if (refused != null) {
            session.bye(refused, true);
            return;
        }
        List<ChatSession> mine = sessions.stream().filter(s -> s.profile.getId().equals(session.profile.getId())).toList();
        if (mine.size() >= PER_PLAYER) {
            sessions.remove(mine.getFirst());
            mine.getFirst().bye("You opened the chat somewhere else.", true);
        }
        if (sessions.size() >= MAX_SIGNED_IN) {
            session.bye("The launcher chat is full.", true);
            return;
        }
        sessions.add(session);
        NovaChatMod.LOG.info("{} opened the launcher chat", session.profile.getName());

        JsonObject welcome = players(null);
        welcome.addProperty("t", "welcome");
        JsonArray lines = new JsonArray();
        history.forEach(lines::add);
        welcome.add("history", lines);
        welcome.add("bounties", BountyBoard.snapshot(BountyData.of(server).ledger, session.profile.getId()));
        graveyard.welcome(welcome, session.profile);
        session.send(welcome);
        playersChanged(null);
    }

    void left(ChatSession session) {
        if (sessions.remove(session)) playersChanged(null);
    }

    /** Still signed in and still welcome? Somebody who has been banned since is shown out. */
    private boolean allowed(ChatSession session) {
        if (closed || !sessions.contains(session)) return false;
        String refused = refusal(session.profile, session.remote());
        if (refused == null) return true;
        sessions.remove(session);
        session.bye(refused, true);
        playersChanged(null);
        return false;
    }

    private boolean tooFast(ChatSession session, String what) {
        if (buckets.computeIfAbsent(session.profile.getId(), id -> new Bucket(5, 1.5)).take()) return false;
        error(session, "Slow down a little. " + what);
        return true;
    }

    private static void error(ChatSession session, String why) {
        JsonObject msg = new JsonObject();
        msg.addProperty("t", "error");
        msg.addProperty("message", why);
        session.send(msg);
    }

    /** A vote, a comment or an epitaph for the graveyard. */
    void graveyard(ChatSession session, JsonObject msg) {
        if (!allowed(session) || tooFast(session, "That didn't go through.")) return;
        String refused;
        try {
            refused = graveyard.asked(session.profile, msg);
        } catch (RuntimeException e) { // nothing our launcher would send
            NovaChatMod.LOG.debug("Bad graveyard request", e);
            return;
        }
        if (refused != null) error(session, refused);
    }

    /** Anything about bounties. Always answers, with the number the launcher gave it. */
    void bountyDesk(ChatSession session, JsonObject msg) {
        if (!allowed(session)) return;
        boolean post = !Set.of("bountyForm", "bountyItems", "bountyPicture").contains(msg.get("t").getAsString());
        Bucket bucket = post ? buckets.computeIfAbsent(session.profile.getId(), id -> new Bucket(5, 1.5))
                : lookups.computeIfAbsent(session.profile.getId(), id -> new Bucket(20, 0.25)); // searching as they type
        JsonObject answer;
        try {
            if (bucket.take()) {
                answer = desk.asked(session.profile, msg);
            } else {
                answer = new JsonObject();
                answer.addProperty("error", "Slow down a little.");
            }
            answer.addProperty("rid", msg.get("rid").getAsInt());
        } catch (RuntimeException e) { // nothing our launcher would send
            NovaChatMod.LOG.debug("Bad bounty request", e);
            return;
        }
        answer.addProperty("t", "answer");
        session.send(answer);
    }

    /** Tell every open launcher something, put together for whoever is reading it. */
    void each(Function<GameProfile, JsonObject> msg) {
        for (ChatSession session : sessions) session.send(msg.apply(session.profile));
    }

    /** Tell one person, wherever they have the launcher open, and nobody else. */
    void only(UUID who, JsonObject msg) {
        for (ChatSession session : sessions) {
            if (session.profile.getId().equals(who)) session.send(msg);
        }
    }

    void say(ChatSession session, String raw) {
        if (!allowed(session)) return;
        String text = raw.replaceAll("[\\p{Cntrl}§]", " ").strip();
        if (text.isEmpty() || text.startsWith("/")) return;
        if (text.length() > 256) text = text.substring(0, 256);
        if (tooFast(session, "That message wasn't sent.")) return;
        Component shown = Component.literal("[Launcher] ").withStyle(ChatFormatting.GRAY)
                .append(Component.literal("<" + session.profile.getName() + "> " + text).withStyle(ChatFormatting.WHITE));
        server.getPlayerList().broadcastSystemMessage(shown, false);
        line("launcher", session.profile, text);
    }

    /** Remember one line of chat and pass it to every open launcher. {@code who} is null for the server itself. */
    void line(String kind, GameProfile who, String text) {
        if (!server.isSameThread()) {
            server.execute(() -> line(kind, who, text));
            return;
        }
        JsonObject msg = new JsonObject();
        msg.addProperty("t", "msg");
        msg.addProperty("kind", kind);
        if (who != null) {
            msg.addProperty("name", who.getName());
            msg.addProperty("uuid", who.getId().toString().replace("-", ""));
        }
        msg.addProperty("text", text.length() > 512 ? text.substring(0, 512) : text);
        msg.addProperty("at", System.currentTimeMillis());
        history.addLast(msg);
        while (history.size() > HISTORY) history.removeFirst();
        for (ChatSession session : sessions) session.send(msg);
    }

    /** The bounty board changed. Everybody gets their own view of it, because only you are told which anonymous ones are yours. */
    void bounties() {
        each(viewer -> {
            JsonObject msg = new JsonObject();
            msg.addProperty("t", "bounties");
            msg.add("board", BountyBoard.snapshot(BountyData.of(server).ledger, viewer.getId()));
            return msg;
        });
    }

    /** Who is in the game and who only has the launcher open. {@code leaving} is on their way out. */
    void playersChanged(ServerPlayer leaving) {
        if (sessions.isEmpty()) return;
        JsonObject now = players(leaving);
        now.addProperty("t", "players");
        for (ChatSession session : sessions) session.send(now);
    }

    private JsonObject players(ServerPlayer leaving) {
        JsonArray game = new JsonArray();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            if (player != leaving) game.add(person(player.getGameProfile()));
        }
        JsonArray launcher = new JsonArray();
        sessions.stream().map(s -> s.profile).distinct().forEach(p -> launcher.add(person(p)));
        JsonObject both = new JsonObject();
        both.add("game", game);
        both.add("launcher", launcher);
        return both;
    }

    private static JsonObject person(GameProfile profile) {
        JsonObject o = new JsonObject();
        o.addProperty("name", profile.getName());
        o.addProperty("uuid", profile.getId().toString().replace("-", ""));
        return o;
    }

    /** Five messages at once, then one every second and a half. */
    private static final class Bucket {
        private final double most, seconds;
        private double tokens;
        private long last = System.nanoTime();

        /** {@code most} at once, and then one every so many {@code seconds}. */
        Bucket(double most, double seconds) {
            this.most = tokens = most;
            this.seconds = seconds;
        }

        boolean take() {
            long now = System.nanoTime();
            tokens = Math.min(most, tokens + (now - last) / (seconds * 1e9));
            last = now;
            if (tokens < 1) return false;
            tokens -= 1;
            return true;
        }
    }
}

package com.nova.chat;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.mojang.authlib.GameProfile;
import com.mojang.authlib.yggdrasil.ProfileResult;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.ByteBufUtil;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.channel.WriteBufferWaterMark;
import io.netty.handler.codec.LengthFieldBasedFrameDecoder;
import java.math.BigInteger;
import java.net.SocketAddress;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * One launcher. Frames are [uint32 length][JSON]; the length is read by the handler in front of us.
 * The launcher's end is src/core/chat.js; change them together.
 */
final class ChatSession extends SimpleChannelInboundHandler<ByteBuf> {
    private static final Set<String> GRAVEYARD = Set.of("vote", "comment", "uncomment", "epitaph");
    private static final Set<String> BOUNTIES = Set.of("bountyForm", "bountyItems", "bountyPost",
            "bountyClaim", "bountyJudge", "bountyPicture");

    private final ChatGateway gateway;
    private final String address;
    private final byte[] challenge = new byte[16];
    private ChannelHandlerContext ctx;
    private boolean answered;   // got the one auth frame we accept
    private boolean pendingOver;
    private SecretKeySpec up, down;
    private long received, sent;
    volatile GameProfile profile;

    ChatSession(ChatGateway gateway, String address) {
        this.gateway = gateway;
        this.address = address;
        new SecureRandom().nextBytes(challenge);
    }

    static LengthFieldBasedFrameDecoder frames(int most) {
        return new LengthFieldBasedFrameDecoder(most, 0, 4, 0, 4);
    }

    boolean isOpen() {
        return ctx.channel().isActive();
    }

    SocketAddress remote() {
        return ctx.channel().remoteAddress();
    }

    @Override
    public void handlerAdded(ChannelHandlerContext context) {
        ctx = context;
        gateway.pendingStarted(address);
        // room for the whole history in one go, before the connection counts as stuck
        ctx.channel().config().setWriteBufferWaterMark(new WriteBufferWaterMark(512 * 1024, 1024 * 1024));
        JsonObject hello = new JsonObject();
        hello.addProperty("t", "hello");
        hello.addProperty("v", 1);
        hello.addProperty("key", Base64.getEncoder().encodeToString(gateway.keys.getPublic().getEncoded()));
        hello.addProperty("token", Base64.getEncoder().encodeToString(challenge));
        write(hello.toString().getBytes(StandardCharsets.UTF_8));
        ctx.executor().schedule(() -> {
            if (profile == null) ctx.close();
        }, 25, TimeUnit.SECONDS);
    }

    @Override
    protected void channelRead0(ChannelHandlerContext context, ByteBuf frame) throws Exception {
        byte[] body = ByteBufUtil.getBytes(frame);
        if (up == null) {
            signIn(parse(body));
            return;
        }
        JsonObject msg = parse(gcm(Cipher.DECRYPT_MODE, up, received++, body));
        String type = msg.get("t").getAsString();
        if (type.equals("ping")) {
            // answered, so the launcher can tell a quiet server from a dead connection
            JsonObject pong = new JsonObject();
            pong.addProperty("t", "pong");
            send(pong);
        } else if (type.equals("say") && profile != null) {
            String text = msg.get("text").getAsString();
            gateway.server.execute(() -> gateway.say(this, text));
        } else if (GRAVEYARD.contains(type) && profile != null) {
            gateway.server.execute(() -> gateway.graveyard(this, msg));
        } else if (BOUNTIES.contains(type) && profile != null) {
            gateway.server.execute(() -> gateway.bountyDesk(this, msg));
        }
    }

    private static JsonObject parse(byte[] json) {
        return JsonParser.parseString(new String(json, StandardCharsets.UTF_8)).getAsJsonObject();
    }

    /**
     * The same proof Minecraft itself uses: the launcher told Mojang it was about to use a secret
     * only it and this server know, and we ask Mojang who that was.
     */
    private void signIn(JsonObject msg) throws Exception {
        if (answered || !msg.get("t").getAsString().equals("auth")) {
            ctx.close();
            return;
        }
        answered = true;
        String name = msg.get("name").getAsString();
        if (!name.matches("\\w{1,16}")) {
            ctx.close();
            return;
        }
        byte[] secret = unbox(msg.get("secret").getAsString());
        if (secret.length != 32 || !MessageDigest.isEqual(challenge, unbox(msg.get("token").getAsString()))) {
            ctx.close();
            return;
        }
        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        sha1.update("nova-chat\0".getBytes(StandardCharsets.US_ASCII));
        sha1.update(secret);
        sha1.update(sha256(gateway.keys.getPublic().getEncoded()));
        String joinHash = new BigInteger(sha1.digest()).toString(16);

        SecretKeySpec fromLauncher = new SecretKeySpec(sha256(label("c2s"), secret), "AES");
        SecretKeySpec toLauncher = new SecretKeySpec(sha256(label("s2c"), secret), "AES");
        gateway.auth.execute(() -> {
            GameProfile found = null;
            String problem = "Mojang couldn't confirm who you are. Try again in a moment.";
            try {
                ProfileResult result = gateway.server.getSessionService().hasJoinedServer(name, joinHash, null);
                if (result != null) found = result.profile();
            } catch (Exception e) {
                NovaChatMod.LOG.warn("Couldn't reach Mojang to check {}: {}", name, e.toString());
                problem = "The server couldn't reach Mojang to check your sign-in.";
            }
            GameProfile who = found;
            String reason = problem;
            ctx.executor().execute(() -> {
                if (!ctx.channel().isActive()) return;
                up = fromLauncher;
                down = toLauncher;
                if (who == null) {
                    bye(reason, false);
                    return;
                }
                profile = who;
                // now that we know who it is, there is room for a picture
                ctx.pipeline().replace("novachat_frames", "novachat_frames", frames(BountyPictures.MOST_BYTES * 4 / 3 + 8192));
                endPending();
                gateway.server.execute(() -> gateway.join(this));
            });
        });
    }

    private byte[] unbox(String base64) throws Exception {
        Cipher rsa = Cipher.getInstance("RSA/ECB/OAEPWithSHA-1AndMGF1Padding");
        rsa.init(Cipher.DECRYPT_MODE, gateway.keys.getPrivate());
        return rsa.doFinal(Base64.getDecoder().decode(base64));
    }

    private static byte[] label(String direction) {
        return (direction + "\0").getBytes(StandardCharsets.US_ASCII);
    }

    private static byte[] sha256(byte[]... parts) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (byte[] part : parts) digest.update(part);
        return digest.digest();
    }

    private static byte[] gcm(int mode, SecretKeySpec key, long counter, byte[] data) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(128, ByteBuffer.allocate(12).putInt(0).putLong(counter).array()));
        return cipher.doFinal(data);
    }

    /** Encrypt and send, from any thread. */
    void send(JsonObject msg) {
        byte[] plain = msg.toString().getBytes(StandardCharsets.UTF_8);
        ctx.executor().execute(() -> sendNow(plain));
    }

    private void sendNow(byte[] plain) {
        if (!ctx.channel().isActive() || down == null) return;
        // a launcher that stops reading must not make the server hold on to everything
        if (!ctx.channel().isWritable()) {
            ctx.close();
            return;
        }
        try {
            write(gcm(Cipher.ENCRYPT_MODE, down, sent++, plain));
        } catch (Exception e) {
            NovaChatMod.LOG.warn("Couldn't send to a launcher", e);
            ctx.close();
        }
    }

    private void write(byte[] body) {
        ctx.writeAndFlush(ctx.alloc().buffer(4 + body.length).writeInt(body.length).writeBytes(body));
    }

    /** Say why, then hang up. {@code refused} tells the launcher not to keep trying. */
    void bye(String reason, boolean refused) {
        JsonObject msg = new JsonObject();
        msg.addProperty("t", "bye");
        msg.addProperty("reason", reason);
        msg.addProperty("refused", refused);
        byte[] plain = msg.toString().getBytes(StandardCharsets.UTF_8);
        ctx.executor().execute(() -> {
            sendNow(plain);
            ctx.writeAndFlush(io.netty.buffer.Unpooled.EMPTY_BUFFER).addListener(ChannelFutureListener.CLOSE);
        });
    }

    private void endPending() {
        if (pendingOver) return;
        pendingOver = true;
        gateway.pendingEnded(address);
    }

    @Override
    public void channelInactive(ChannelHandlerContext context) {
        endPending();
        gateway.server.execute(() -> gateway.left(this));
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext context, Throwable cause) {
        NovaChatMod.LOG.debug("Launcher connection closed", cause);
        context.close();
    }
}

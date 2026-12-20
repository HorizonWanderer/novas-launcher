package com.nova.chat;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.GameProfile;
import com.nova.chat.BountyLedger.Bounty;
import com.nova.chat.BountyLedger.Hunter;
import com.nova.chat.BountyLedger.Job;
import com.nova.chat.BountyLedger.Kind;
import com.nova.chat.BountyLedger.Person;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.storage.LevelResource;

/**
 * What the launcher can do about bounties. Posting one still takes the reward out of the poster's
 * inventory, so they have to be in the game, and what they carry is sent to nobody but them. Saying a
 * task is done, showing proof of it and judging that work from anywhere.
 */
final class BountyDesk {
    private static final int NOTE = 200, FOUND = 8, PLAYERS = 300, MOST = 2304;

    private record Named(Item item, String id, String name, String lower) {}

    private final MinecraftServer server;
    private final BountyBoard board;
    private List<Named> items;

    BountyDesk(MinecraftServer server, BountyBoard board) {
        this.server = server;
        this.board = board;
    }

    /** Answers one request. A field called error says why not. */
    JsonObject asked(GameProfile by, JsonObject msg) {
        return switch (msg.get("t").getAsString()) {
            case "bountyForm" -> form(by);
            case "bountyItems" -> search(msg.get("q").getAsString());
            case "bountyPicture" -> picture(by, msg);
            default -> {
                JsonObject answer = new JsonObject();
                String refused = switch (msg.get("t").getAsString()) {
                    case "bountyPost" -> post(by, msg);
                    case "bountyClaim" -> claim(by, msg);
                    case "bountyJudge" -> judge(by, msg);
                    default -> throw new IllegalArgumentException("Unknown request");
                };
                if (refused != null) answer.addProperty("error", refused);
                yield answer;
            }
        };
    }

    /** What there is to choose from: who can be a target, and what they have on them. */
    private JsonObject form(GameProfile by) {
        JsonObject form = new JsonObject();
        ServerPlayer player = server.getPlayerList().getPlayer(by.getId());
        form.addProperty("inGame", player != null && player.isAlive());
        JsonArray rewards = new JsonArray();
        if (player != null && player.isAlive()) {
            Map<Integer, ItemStack> sorts = new LinkedHashMap<>();
            for (ItemStack stack : player.getInventory().items) {
                if (!stack.isEmpty()) sorts.putIfAbsent(key(stack), stack);
            }
            sorts.forEach((key, stack) -> {
                JsonObject o = new JsonObject();
                o.addProperty("key", key);
                o.addProperty("item", BountyBoard.id(stack.getItem()));
                o.addProperty("name", BountyBoard.called(stack));
                o.addProperty("count", BountyBoard.carried(player, stack));
                rewards.add(o);
            });
        }
        form.add("rewards", rewards);
        JsonArray players = new JsonArray();
        for (Person person : played(by.getId())) {
            JsonObject o = new JsonObject();
            o.addProperty("name", person.name());
            o.addProperty("uuid", person.id().toString().replace("-", ""));
            players.add(o);
        }
        form.add("players", players);
        return form;
    }

    /** The same for two stacks that could be one, whatever their size. */
    private static int key(ItemStack stack) {
        return ItemStack.hashItemAndComponents(stack);
    }

    /** Everyone who has played here, but for {@code but}. */
    private List<Person> played(UUID but) {
        Map<UUID, Person> people = new LinkedHashMap<>();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            people.put(player.getUUID(), new Person(player.getUUID(), player.getGameProfile().getName()));
        }
        Path saves = server.getWorldPath(LevelResource.PLAYER_DATA_DIR);
        try (Stream<Path> files = Files.isDirectory(saves) ? Files.list(saves) : Stream.empty()) {
            files.map(file -> file.getFileName().toString()).filter(name -> name.matches("[0-9a-f-]{36}\\.dat")).forEach(name -> {
                UUID id = UUID.fromString(name.substring(0, 36));
                if (people.containsKey(id) || server.getProfileCache() == null) return;
                // only names the server remembers: this one never asks Mojang
                server.getProfileCache().get(id).ifPresent(profile -> people.put(id, new Person(id, profile.getName())));
            });
        } catch (IOException | RuntimeException e) {
            NovaChatMod.LOG.warn("Couldn't list who has played here", e);
        }
        people.remove(but);
        return people.values().stream().sorted(Comparator.comparing(p -> p.name().toLowerCase(Locale.ROOT))).limit(PLAYERS).toList();
    }

    private JsonObject search(String words) {
        if (items == null) { // thousands in a big pack, and they never change
            items = new ArrayList<>();
            for (Item item : BuiltInRegistries.ITEM) {
                if (item == Items.AIR) continue;
                String name = item.getName(new ItemStack(item)).getString();
                items.add(new Named(item, BountyBoard.id(item), name, name.toLowerCase(Locale.ROOT)));
            }
        }
        String q = words.strip().toLowerCase(Locale.ROOT);
        JsonArray found = new JsonArray();
        if (!q.isEmpty() && q.length() <= 60) {
            items.stream().filter(i -> i.lower.contains(q) || i.id.contains(q))
                    .sorted(Comparator.comparing((Named i) -> !i.lower.equals(q)).thenComparing(i -> !i.lower.startsWith(q))
                            .thenComparing(i -> i.name.length()).thenComparing(Named::id))
                    .limit(FOUND).forEach(i -> {
                        JsonObject o = new JsonObject();
                        o.addProperty("id", i.id);
                        o.addProperty("name", i.name);
                        found.add(o);
                    });
        }
        JsonObject answer = new JsonObject();
        answer.add("items", found);
        return answer;
    }

    /** "I've done it", for a task. The server does the rest itself. */
    private String claim(GameProfile by, JsonObject msg) {
        Bounty<CompoundTag> b = BountyData.of(server).ledger.find(msg.get("id").getAsInt());
        if (b == null || b.job().kind() != Kind.TASK) return "That bounty isn't open any more.";
        if (!b.canBeEarnedBy(by.getId())) return "That's your own bounty.";
        if (server.getPlayerList().getPlayer(by.getId()) == null
                && !Files.exists(server.getWorldPath(LevelResource.PLAYER_DATA_DIR).resolve(by.getId() + ".dat"))) {
            return "You haven't played on this server yet.";
        }
        String note = Tombstone.tidy(msg.get("note").getAsString(), NOTE), picture = "";
        if (!msg.get("picture").getAsString().isEmpty()) {
            byte[] jpeg = Base64.getDecoder().decode(msg.get("picture").getAsString());
            if (!BountyPictures.good(jpeg)) return "The server can't read that picture.";
            try {
                picture = BountyPictures.keep(server, jpeg);
            } catch (IOException e) {
                NovaChatMod.LOG.warn("Couldn't keep a bounty picture", e);
                return "The server couldn't save that picture.";
            }
        }
        return board.done(server, b, new Person(by.getId(), by.getName()), note, picture);
    }

    private String judge(GameProfile by, JsonObject msg) {
        BountyLedger<CompoundTag> ledger = BountyData.of(server).ledger;
        Bounty<CompoundTag> b = ledger.find(msg.get("id").getAsInt());
        if (b == null) return "That bounty isn't open any more.";
        if (!b.poster().id().equals(by.getId())) return "That's up to whoever posted it.";
        Hunter hunter = ledger.tagged(b, msg.get("tag").getAsString());
        if (hunter == null) return "They haven't said they've done it.";
        return board.judge(server, b, hunter, msg.get("yes").getAsBoolean(), new Person(by.getId(), by.getName()));
    }

    /** A picture somebody sent as proof. From an anonymous bounty, only the two people it's between can see it. */
    private JsonObject picture(GameProfile by, JsonObject msg) {
        JsonObject answer = new JsonObject();
        BountyLedger<CompoundTag> ledger = BountyData.of(server).ledger;
        int id = msg.get("id").getAsInt();
        Bounty<CompoundTag> b = Stream.concat(ledger.open.stream(), ledger.claimed.stream()).filter(x -> x.id() == id).findFirst().orElse(null);
        Hunter hunter = b == null ? null : ledger.tagged(b, msg.get("tag").getAsString());
        boolean may = hunter != null && (!b.anonymous() || b.poster().id().equals(by.getId()) || hunter.who().id().equals(by.getId()));
        byte[] jpeg = may && !hunter.picture().isEmpty() ? BountyPictures.read(server, hunter.picture()) : null;
        if (jpeg == null) answer.addProperty("error", "That picture is gone.");
        else answer.addProperty("picture", Base64.getEncoder().encodeToString(jpeg));
        return answer;
    }

    private String post(GameProfile by, JsonObject msg) {
        ServerPlayer player = server.getPlayerList().getPlayer(by.getId());
        if (player == null) return "Join the server first. The reward comes out of your inventory.";
        if (!player.isAlive()) return "Respawn first.";
        Kind kind = Kind.valueOf(msg.get("kind").getAsString());

        Person target = null;
        if (kind == Kind.KILL || kind == Kind.LOOT) {
            String name = msg.get("target").getAsString();
            if (name.equalsIgnoreCase(by.getName())) return "You can't put a bounty on yourself.";
            target = played(by.getId()).stream().filter(p -> p.name().equalsIgnoreCase(name)).findFirst().orElse(null);
            if (target == null) return "Choose who it's about.";
        }
        Job job;
        if (kind == Kind.KILL) {
            job = Job.kill(target);
        } else if (kind == Kind.TASK) {
            job = BountyBoard.task(msg.get("what").getAsString());
            if (job == null) return "Say what needs doing.";
        } else {
            ResourceLocation id = ResourceLocation.tryParse(msg.get("item").getAsString());
            Item item = id == null ? Items.AIR : BuiltInRegistries.ITEM.get(id); // air if there's no such thing
            if (item == Items.AIR) return "Choose an item from the list.";
            int count = msg.get("count").getAsInt();
            if (count < 1 || count > MOST) return "Ask for 1 to " + MOST + " of them.";
            job = BountyBoard.items(kind, target, item, count);
        }

        int key = msg.get("reward").getAsInt(), amount = msg.get("amount").getAsInt();
        if (amount < 1 || amount > MOST) return "The reward has to be 1 to " + MOST + " of something.";
        for (ItemStack stack : player.getInventory().items) {
            if (!stack.isEmpty() && key(stack) == key) return board.post(player, job, msg.get("anonymous").getAsBoolean(), stack, amount);
        }
        return "You don't have that reward on you any more.";
    }
}

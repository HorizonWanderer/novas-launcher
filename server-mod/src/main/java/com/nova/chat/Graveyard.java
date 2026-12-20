package com.nova.chat;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.GameProfile;
import com.nova.chat.BountyLedger.Person;
import com.nova.chat.Tombstone.Fate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ArmorItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.ItemContainerContents;
import net.minecraft.world.level.Level;
import net.neoforged.neoforge.common.Tags;
import net.neoforged.neoforge.common.util.FakePlayer;

/**
 * A tombstone for every death, shown in the launcher. Everyone gets {@link #stone}: the cause, the
 * biome and roughly how much was lost. Only the dead player gets {@link #run}: the coordinates, a
 * map and the time left. Keep those two apart.
 *
 * Everything here runs on the server thread.
 */
final class Graveyard {
    /** A death this tick, until the items or the corpse have appeared. */
    private static final class Fallen {
        Person who;
        String cause, place, epitaph;
        ServerLevel level;
        BlockPos at;
        List<ItemStack> carried;
        Entity corpse;
        List<ItemEntity> drops = List.of();
        List<ItemStack> dropped = List.of();
    }

    private final Map<UUID, Fallen> fallen = new HashMap<>();
    private final Random random = new Random();
    private MinecraftServer server; // null while there's no launcher chat to show anything in
    private ChatGateway gateway;
    private int ticks;
    // whoever last reached for an item, so that when it vanishes in the same moment we know who has it
    private ItemEntity reachedFor;
    private ServerPlayer reachedBy;
    private int reachedAt, reachedCount;
    private Item reachedSort;
    private final Looting.Listener looted;

    Graveyard(Looting.Listener looted) {
        this.looted = looted;
    }

    void start(MinecraftServer server, ChatGateway gateway) {
        this.server = server;
        this.gateway = gateway;
    }

    void stop() {
        server = null;
        gateway = null;
        fallen.clear();
        reachedFor = null;
        reachedBy = null;
    }

    private boolean watching(Entity entity) {
        return server != null && entity.level() instanceof ServerLevel && server.isSameThread();
    }

    // ───────────── a death ─────────────

    /** {@code kind} is the damage type's message id, such as "fall". */
    void died(ServerPlayer player, String kind) {
        if (!watching(player) || player instanceof FakePlayer) return;
        Fallen f = new Fallen();
        f.who = new Person(player.getUUID(), player.getGameProfile().getName());
        f.cause = Tombstone.tidy(player.getCombatTracker().getDeathMessage().getString(), 200);
        f.level = player.serverLevel();
        f.at = player.blockPosition();
        f.place = place(f.level, f.at);
        f.epitaph = Epitaphs.pick(kind, random);
        f.carried = new ArrayList<>();
        for (int i = 0; i < player.getInventory().getContainerSize(); i++) {
            ItemStack stack = player.getInventory().getItem(i);
            if (!stack.isEmpty()) f.carried.add(stack.copy());
        }
        fallen.put(player.getUUID(), f);
    }

    void dropped(Entity who, Iterable<ItemEntity> drops) {
        Fallen f = fallen.get(who.getUUID());
        if (f == null) return;
        // the Corpse mod may be about to empty this list: copy it, and look again at the end of the tick
        f.drops = new ArrayList<>();
        f.dropped = new ArrayList<>();
        for (ItemEntity drop : drops) {
            f.drops.add(drop);
            f.dropped.add(drop.getItem().copy());
        }
    }

    void appeared(Entity entity) {
        if (fallen.isEmpty() || !watching(entity) || !Corpses.is(entity)) return;
        UUID owner = Corpses.owner(entity);
        Fallen f = owner == null ? null : fallen.get(owner);
        if (f != null) f.corpse = entity;
    }

    private void bury(Fallen f) {
        Run run = new Run();
        List<ItemStack> lost = new ArrayList<>();
        boolean known = true;
        if (f.corpse != null) {
            List<ItemStack> inside = Corpses.items(f.corpse);
            known = inside != null;
            lost.addAll(known ? inside : f.carried);
            run.corpse = f.corpse.getUUID();
            run.inCorpse = run.total = lost.size();
        } else {
            for (int i = 0; i < f.drops.size(); i++) {
                ItemEntity drop = f.drops.get(i);
                boolean gone = drop.isRemoved(); // straight into the lava
                if (!gone && f.level.getEntity(drop.getUUID()) == null) continue; // never really dropped
                lost.add(f.dropped.get(i));
                run.total++;
                if (!gone) run.loose.put(drop.getUUID(), 1.0);
            }
        }

        long now = System.currentTimeMillis();
        Fate fate = lost.isEmpty() || !known ? Fate.NOTHING_LOST : run.nothingLeft() ? Fate.LOST : Fate.OPEN;
        double worth = lost.stream().mapToDouble(Graveyard::worth).sum();
        GraveData data = GraveData.of(server);
        Tombstone grave = new Tombstone(data.nextId++, f.who, f.cause, f.place, now,
                Tombstone.tier(lost.size(), worth), f.epitaph, fate);
        if (fate == Fate.LOST) grave.settledAt = now;
        if (fate == Fate.OPEN) {
            run.dimension = f.level.dimension().location().toString();
            move(run, f.at);
            Terrain.draw(f.level, f.at, run);
            grave.run = run;
            follow(grave);
        }
        Tombstone out = data.add(grave);
        data.setDirty();
        if (out != null) {
            JsonObject gone = message("graveGone");
            gone.addProperty("id", out.id);
            gateway.each(viewer -> gone);
        }
        publish(grave);
        if (grave.run != null) tellRun(grave, true);
    }

    /** Rough, so that modded items count too: how rare, how sturdy, enchanted, or full of things. */
    private static double worth(ItemStack stack) {
        double worth = 0.5 + 3 * stack.getRarity().ordinal();
        if (stack.isDamageableItem()) worth += 1.5;
        if (stack.isEnchanted()) worth += 3;
        if (stack.getMaxDamage() >= 1500 || stack.getItem() instanceof ArmorItem armour && armour.getToughness() > 0) worth += 4;
        ItemContainerContents contents = stack.getOrDefault(DataComponents.CONTAINER, ItemContainerContents.EMPTY);
        if (contents.nonEmptyStream().findAny().isPresent()) worth += 8;
        if (stack.is(Tags.Items.GEMS_DIAMOND)) worth += stack.getCount() / 4.0;
        if (stack.is(Tags.Items.INGOTS_NETHERITE)) worth += stack.getCount() * 3;
        return worth;
    }

    // ───────────── following what was left behind ─────────────

    void tick() {
        if (server == null) return;
        ticks++;
        if (!fallen.isEmpty()) {
            List<Fallen> now = new ArrayList<>(fallen.values());
            fallen.clear();
            now.forEach(this::bury);
        }
        GraveData data = GraveData.of(server);
        for (Tombstone grave : data.graves) {
            Run run = grave.run;
            if (run == null || run.corpse == null && ticks % 20 != 0) continue;
            int x = run.x, y = run.y, z = run.z;
            double taken = run.taken, inCorpse = run.inCorpse;
            boolean ticking = run.ticking;
            boolean busy = follow(grave);
            // over when it's all gone, or when they've taken what they wanted and left the rest
            if (run.nothingLeft() || run.recovered() && !busy) {
                settle(grave);
                continue;
            }
            if (x != run.x || y != run.y || z != run.z) run.moved = true;
            if (run.moved || taken != run.taken || inCorpse != run.inCorpse) data.setDirty();
            // a falling or floating corpse moves every tick, and once a second is plenty to hear of it
            if (ticking != run.ticking || run.moved && ticks % 20 == 0
                    || run.left >= 0 && run.ticking && ticks % 100 == 0) tellRun(grave, false);
        }
    }

    /** Look at what's there now. Says whether its owner isn't done with it. */
    private boolean follow(Tombstone grave) {
        Run run = grave.run;
        if (run.corpse != null) {
            Entity corpse = find(run, run.corpse);
            run.ticking = corpse != null && ticking(corpse);
            if (corpse == null) return true; // unloaded: nothing can have changed
            move(run, corpse.blockPosition());
            run.left = Corpses.left(corpse);
            ServerPlayer owner = server.getPlayerList().getPlayer(grave.who.id());
            boolean busy = owner != null && Corpses.open(owner) == corpse;
            List<ItemStack> inside = Corpses.items(corpse);
            if (inside != null) run.corpseHolds(inside.size(), busy);
            return busy;
        }
        run.ticking = false;
        int soonest = Integer.MAX_VALUE;
        for (UUID id : run.loose.keySet()) {
            if (!(find(run, id) instanceof ItemEntity item)) continue;
            if (!run.ticking) move(run, item.blockPosition());
            run.ticking |= ticking(item);
            if (item.getAge() >= 0) soonest = Math.min(soonest, item.lifespan - item.getAge());
        }
        if (soonest != Integer.MAX_VALUE) run.left = Math.max(0, soonest);
        return true; // loose things are over when they're gone, not before
    }

    private static boolean ticking(Entity entity) {
        return ((ServerLevel) entity.level()).isPositionEntityTicking(entity.blockPosition());
    }

    private static void move(Run run, BlockPos to) {
        run.x = to.getX();
        run.y = to.getY();
        run.z = to.getZ();
    }

    /** Things fall through portals, so it may not be in the dimension it was left in. */
    private Entity find(Run run, UUID id) {
        for (ServerLevel level : server.getAllLevels()) {
            Entity entity = level.getEntity(id);
            if (entity == null) continue;
            run.dimension = level.dimension().location().toString();
            return entity;
        }
        return null;
    }

    void reachedFor(ItemEntity item, Player by) {
        if (!watching(item) || !(by instanceof ServerPlayer player)) return;
        reachedFor = item;
        reachedBy = player;
        reachedSort = item.getItem().getItem();
        reachedCount = item.getItem().getCount();
        reachedAt = server.getTickCount();
    }

    /** Something left the world. Being unloaded with its chunk doesn't count: it'll be back. */
    void vanished(Entity entity) {
        if (!watching(entity) || entity.getRemovalReason() == null || !entity.getRemovalReason().shouldDestroy()) return;
        ItemEntity item = entity instanceof ItemEntity i ? i : null;
        if (item == null && !Corpses.is(entity)) return;
        UUID id = entity.getUUID();
        GraveData data = GraveData.of(server);
        for (Tombstone grave : data.graves) {
            Run run = grave.run;
            if (run == null || !(id.equals(run.corpse) || run.loose.containsKey(id))) continue;
            if (item == null) {
                // a corpse that times out drops what it still held just before this
                run.spilled(run.inCorpse <= 0 ? List.of() : entity.level()
                        .getEntitiesOfClass(ItemEntity.class, entity.getBoundingBox().inflate(2), e -> e.getAge() == 0)
                        .stream().map(Entity::getUUID).toList());
            } else if (item == reachedFor && reachedAt == server.getTickCount()) {
                run.pickedUp(id, reachedBy.getUUID().equals(grave.who.id()));
                looted.looted(grave.who.id(), reachedBy, reachedSort, reachedCount);
            } else {
                UUID pile = item.getItem().isEmpty() ? pileBeside(run, item) : null;
                if (pile != null) run.merged(id, pile);
                else run.pickedUp(id, false); // despawned, burned, blown up
            }
            data.setDirty();
            if (run.nothingLeft()) settle(grave);
            else if (item == null) tellRun(grave, false);
            return;
        }
    }

    /** An item that went empty has joined a pile of the same thing beside it. */
    private UUID pileBeside(Run run, ItemEntity item) {
        UUID pile = null;
        double nearest = 4;
        for (UUID other : run.loose.keySet()) {
            Entity e = other.equals(item.getUUID()) ? null : find(run, other);
            if (e == null || e.level() != item.level() || e.distanceToSqr(item) >= nearest) continue;
            nearest = e.distanceToSqr(item);
            pile = other;
        }
        return pile;
    }

    private void settle(Tombstone grave) {
        grave.settle(grave.run.recovered() ? Fate.RECOVERED : Fate.LOST, System.currentTimeMillis());
        GraveData.of(server).setDirty();
        JsonObject over = message("runOver");
        over.addProperty("id", grave.id);
        gateway.only(grave.who.id(), over);
        publish(grave);
    }

    // ───────────── what launchers ask for ─────────────

    /** Handles one request. Answers why not, or null. */
    String asked(GameProfile by, JsonObject msg) {
        GraveData data = GraveData.of(server);
        Tombstone grave = data.find(msg.get("id").getAsInt());
        if (grave == null) return "That tombstone has crumbled away.";
        String refused = switch (msg.get("t").getAsString()) {
            case "epitaph" -> grave.rewrite(by.getId(), msg.get("text").getAsString());
            case "vote" -> grave.vote(by.getId(), msg.get("vote").getAsInt());
            case "comment" -> grave.comment(new Person(by.getId(), by.getName()),
                    msg.get("text").getAsString(), System.currentTimeMillis());
            case "uncomment" -> grave.uncomment(by.getId(), server.getPlayerList().isOp(by), msg.get("comment").getAsInt());
            default -> null;
        };
        if (refused != null) return refused;
        data.setDirty();
        publish(grave);
        return null;
    }

    // ───────────── telling people ─────────────

    /** Adds what a launcher gets when it connects. */
    void welcome(JsonObject msg, GameProfile viewer) {
        JsonArray graves = new JsonArray(), runs = new JsonArray();
        for (Tombstone grave : GraveData.of(server).graves) {
            graves.add(stone(grave, viewer.getId(), server.getPlayerList().isOp(viewer)));
            if (grave.run != null && grave.who.id().equals(viewer.getId())) runs.add(run(grave, true));
        }
        msg.add("graves", graves);
        msg.add("runs", runs);
    }

    private void publish(Tombstone grave) {
        gateway.each(viewer -> {
            JsonObject msg = message("grave");
            msg.add("grave", stone(grave, viewer.getId(), server.getPlayerList().isOp(viewer)));
            return msg;
        });
    }

    private void tellRun(Tombstone grave, boolean withMap) {
        grave.run.moved = false;
        JsonObject msg = message("run");
        msg.add("run", run(grave, withMap));
        gateway.only(grave.who.id(), msg);
    }

    private static JsonObject message(String type) {
        JsonObject msg = new JsonObject();
        msg.addProperty("t", type);
        return msg;
    }

    /** The public side, as {@code viewer} sees it. Nothing from {@link Run} may go in here. */
    static JsonObject stone(Tombstone g, UUID viewer, boolean operator) {
        JsonObject o = new JsonObject();
        o.addProperty("id", g.id);
        o.addProperty("name", g.who.name());
        o.addProperty("uuid", plain(g.who.id()));
        o.addProperty("cause", g.cause);
        o.addProperty("place", g.place);
        o.addProperty("at", g.at);
        o.addProperty("tier", g.tier);
        o.addProperty("epitaph", g.epitaph);
        o.addProperty("fate", g.fate.name());
        o.addProperty("settledAt", g.settledAt);
        o.addProperty("up", g.votes(true));
        o.addProperty("down", g.votes(false));
        Boolean vote = g.votes.get(viewer);
        o.addProperty("vote", vote == null ? 0 : vote ? 1 : -1);
        o.addProperty("mine", g.who.id().equals(viewer));
        JsonArray comments = new JsonArray();
        for (Tombstone.Comment c : g.comments) {
            JsonObject line = new JsonObject();
            line.addProperty("id", c.id());
            line.addProperty("name", c.by().name());
            line.addProperty("uuid", plain(c.by().id()));
            line.addProperty("text", c.text());
            line.addProperty("at", c.at());
            line.addProperty("removable", operator || c.by().id().equals(viewer));
            comments.add(line);
        }
        o.add("comments", comments);
        return o;
    }

    /** The private side: only ever sent to {@code g.who}. The map doesn't change, so it goes once. */
    static JsonObject run(Tombstone g, boolean withMap) {
        Run run = g.run;
        JsonObject o = new JsonObject();
        o.addProperty("id", g.id);
        o.addProperty("dimension", dimension(ResourceLocation.parse(run.dimension)));
        o.addProperty("x", run.x);
        o.addProperty("y", run.y);
        o.addProperty("z", run.z);
        o.addProperty("corpse", run.corpse != null);
        o.addProperty("left", run.left < 0 ? -1 : run.left * 50L);
        o.addProperty("ticking", run.ticking);
        if (withMap) {
            o.addProperty("mapX", run.mapX);
            o.addProperty("mapZ", run.mapZ);
            o.addProperty("mapSize", Run.MAP);
            o.addProperty("map", Base64.getEncoder().encodeToString(run.map));
        }
        return o;
    }

    private static String plain(UUID id) {
        return id.toString().replace("-", "");
    }

    private static String place(ServerLevel level, BlockPos at) {
        String dimension = dimension(level.dimension().location());
        ResourceLocation id = level.getBiome(at).unwrapKey().map(key -> key.location()).orElse(null);
        if (id == null) return "somewhere in " + dimension;
        String key = "biome." + id.getNamespace() + "." + id.getPath().replace('/', '.');
        String biome = Component.translatable(key).getString();
        if (biome.isBlank() || biome.equals(key)) biome = Places.title(id.getPath());
        return Places.describe(dimension, level.dimension() == Level.OVERWORLD, biome);
    }

    private static String dimension(ResourceLocation id) {
        return Places.dimension(id.getPath());
    }
}

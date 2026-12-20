package com.nova.chat;

import com.nova.chat.BountyLedger.Person;
import java.util.LinkedList;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.saveddata.SavedData;

/** The tombstones as they are kept in the world (data/novachat_graves.dat). */
final class GraveData extends SavedData {
    static final int KEPT = 30;

    /** Newest first. */
    final LinkedList<Tombstone> graves = new LinkedList<>();
    int nextId = 1;

    static GraveData of(MinecraftServer server) {
        return server.overworld().getDataStorage()
                .computeIfAbsent(new SavedData.Factory<>(GraveData::new, GraveData::load, null), "novachat_graves");
    }

    Tombstone find(int id) {
        for (Tombstone grave : graves) if (grave.id == id) return grave;
        return null;
    }

    /** Puts a new one at the front. Once it's full the oldest makes way, settled ones first: that one is returned. */
    Tombstone add(Tombstone grave) {
        Tombstone out = null;
        if (graves.size() >= KEPT) {
            out = graves.getLast();
            for (Tombstone old : graves) if (old.run == null) out = old;
            graves.remove(out);
        }
        graves.addFirst(grave);
        return out;
    }

    static GraveData load(CompoundTag tag, HolderLookup.Provider registries) {
        GraveData data = new GraveData();
        data.nextId = Math.max(1, tag.getInt("nextId"));
        for (Tag t : tag.getList("graves", Tag.TAG_COMPOUND)) data.graves.add(grave((CompoundTag) t));
        return data;
    }

    @Override
    public CompoundTag save(CompoundTag tag, HolderLookup.Provider registries) {
        tag.putInt("nextId", nextId);
        ListTag all = new ListTag();
        for (Tombstone grave : graves) all.add(tag(grave));
        tag.put("graves", all);
        return tag;
    }

    private static CompoundTag tag(Tombstone g) {
        CompoundTag t = new CompoundTag();
        t.putInt("id", g.id);
        person(t, g.who);
        t.putString("cause", g.cause);
        t.putString("place", g.place);
        t.putLong("at", g.at);
        t.putInt("tier", g.tier);
        t.putString("epitaph", g.epitaph);
        t.putString("fate", g.fate.name());
        t.putLong("settledAt", g.settledAt);
        ListTag votes = new ListTag();
        g.votes.forEach((who, up) -> {
            CompoundTag v = new CompoundTag();
            v.putUUID("who", who);
            v.putBoolean("up", up);
            votes.add(v);
        });
        t.put("votes", votes);
        ListTag comments = new ListTag();
        for (Tombstone.Comment c : g.comments) {
            CompoundTag o = new CompoundTag();
            o.putInt("id", c.id());
            person(o, c.by());
            o.putString("text", c.text());
            o.putLong("at", c.at());
            comments.add(o);
        }
        t.put("comments", comments);
        t.putInt("nextComment", g.nextComment);
        if (g.run != null) t.put("run", tag(g.run));
        return t;
    }

    private static Tombstone grave(CompoundTag t) {
        Tombstone.Fate fate;
        try {
            fate = Tombstone.Fate.valueOf(t.getString("fate"));
        } catch (IllegalArgumentException e) {
            fate = Tombstone.Fate.LOST;
        }
        Tombstone g = new Tombstone(t.getInt("id"), person(t), t.getString("cause"), t.getString("place"),
                t.getLong("at"), t.getInt("tier"), t.getString("epitaph"), fate);
        g.settledAt = t.getLong("settledAt");
        for (Tag tag : t.getList("votes", Tag.TAG_COMPOUND)) {
            CompoundTag v = (CompoundTag) tag;
            g.votes.put(v.getUUID("who"), v.getBoolean("up"));
        }
        for (Tag tag : t.getList("comments", Tag.TAG_COMPOUND)) {
            CompoundTag c = (CompoundTag) tag;
            g.comments.add(new Tombstone.Comment(c.getInt("id"), person(c), c.getString("text"), c.getLong("at")));
        }
        g.nextComment = t.getInt("nextComment");
        if (t.contains("run")) g.run = run(t.getCompound("run"));
        return g;
    }

    private static CompoundTag tag(Run run) {
        CompoundTag t = new CompoundTag();
        t.putString("dimension", run.dimension);
        t.putInt("x", run.x);
        t.putInt("y", run.y);
        t.putInt("z", run.z);
        t.putInt("mapX", run.mapX);
        t.putInt("mapZ", run.mapZ);
        t.putByteArray("map", run.map);
        t.putDouble("total", run.total);
        t.putDouble("taken", run.taken);
        t.putDouble("inCorpse", run.inCorpse);
        t.putInt("left", run.left);
        if (run.corpse != null) t.putUUID("corpse", run.corpse);
        ListTag loose = new ListTag();
        run.loose.forEach((item, worth) -> {
            CompoundTag l = new CompoundTag();
            l.putUUID("item", item);
            l.putDouble("worth", worth);
            loose.add(l);
        });
        t.put("loose", loose);
        return t;
    }

    private static Run run(CompoundTag t) {
        Run run = new Run();
        run.dimension = t.getString("dimension");
        run.x = t.getInt("x");
        run.y = t.getInt("y");
        run.z = t.getInt("z");
        run.mapX = t.getInt("mapX");
        run.mapZ = t.getInt("mapZ");
        run.map = t.getByteArray("map");
        run.total = t.getDouble("total");
        run.taken = t.getDouble("taken");
        run.inCorpse = t.getDouble("inCorpse");
        run.left = t.getInt("left");
        if (t.hasUUID("corpse")) run.corpse = t.getUUID("corpse");
        for (Tag tag : t.getList("loose", Tag.TAG_COMPOUND)) {
            CompoundTag l = (CompoundTag) tag;
            run.loose.put(l.getUUID("item"), l.getDouble("worth"));
        }
        return run;
    }

    private static void person(CompoundTag t, Person person) {
        t.putUUID("who", person.id());
        t.putString("name", person.name());
    }

    private static Person person(CompoundTag t) {
        return new Person(t.getUUID("who"), t.getString("name"));
    }
}

package com.nova.chat;

import com.nova.chat.BountyLedger.Bounty;
import com.nova.chat.BountyLedger.Hunter;
import com.nova.chat.BountyLedger.Job;
import com.nova.chat.BountyLedger.Kind;
import com.nova.chat.BountyLedger.Person;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.saveddata.SavedData;

/**
 * The bounty board as it is kept in the world (data/novachat_bounties.dat), so it survives
 * restarts. A reward is {item, count}: the item's own saved form and how many of it.
 */
final class BountyData extends SavedData {
    final BountyLedger<CompoundTag> ledger = new BountyLedger<>();

    static BountyData of(MinecraftServer server) {
        return server.overworld().getDataStorage()
                .computeIfAbsent(new SavedData.Factory<>(BountyData::new, BountyData::load, null), "novachat_bounties");
    }

    static BountyData load(CompoundTag tag, HolderLookup.Provider registries) {
        BountyData data = new BountyData();
        data.ledger.nextId = Math.max(1, tag.getInt("nextId"));
        for (Tag t : tag.getList("open", Tag.TAG_COMPOUND)) data.ledger.open.add(bounty((CompoundTag) t));
        for (Tag t : tag.getList("claimed", Tag.TAG_COMPOUND)) data.ledger.claimed.add(bounty((CompoundTag) t));
        for (Tag t : tag.getList("owed", Tag.TAG_COMPOUND)) {
            CompoundTag owed = (CompoundTag) t;
            for (Tag reward : owed.getList("rewards", Tag.TAG_COMPOUND)) {
                data.ledger.owe(owed.getUUID("who"), (CompoundTag) reward);
            }
        }
        return data;
    }

    @Override
    public CompoundTag save(CompoundTag tag, HolderLookup.Provider registries) {
        tag.putInt("nextId", ledger.nextId);
        tag.put("open", list(ledger.open));
        tag.put("claimed", list(ledger.claimed));
        ListTag owed = new ListTag();
        ledger.owed.forEach((who, rewards) -> {
            CompoundTag entry = new CompoundTag();
            entry.putUUID("who", who);
            ListTag all = new ListTag();
            all.addAll(rewards);
            entry.put("rewards", all);
            owed.add(entry);
        });
        tag.put("owed", owed);
        return tag;
    }

    private static ListTag list(List<Bounty<CompoundTag>> bounties) {
        ListTag list = new ListTag();
        for (Bounty<CompoundTag> b : bounties) {
            CompoundTag t = new CompoundTag();
            t.putInt("id", b.id());
            person(t, "poster", b.poster());
            t.putString("kind", b.job().kind().name());
            if (b.job().target() != null) person(t, "target", b.job().target());
            t.putString("what", b.job().what());
            if (b.job().item() != null) t.putString("wanted", b.job().item());
            t.putInt("wantedCount", b.job().count());
            t.put("reward", b.reward());
            t.putString("label", b.label());
            t.putLong("postedAt", b.postedAt());
            t.putBoolean("anonymous", b.anonymous());
            ListTag waiting = new ListTag();
            for (Hunter hunter : b.hunters()) {
                CompoundTag h = new CompoundTag();
                person(h, "who", hunter.who());
                h.putString("tag", hunter.tag());
                h.putString("note", hunter.note());
                h.putString("picture", hunter.picture());
                h.putBoolean("turnedDown", hunter.turnedDown());
                waiting.add(h);
            }
            t.put("waiting", waiting);
            ListTag looted = new ListTag();
            b.looted().forEach((who, count) -> {
                CompoundTag l = new CompoundTag();
                l.putUUID("who", who);
                l.putInt("count", count);
                looted.add(l);
            });
            t.put("looted", looted);
            if (b.claimer() != null) {
                person(t, "claimer", b.claimer());
                t.putLong("claimedAt", b.claimedAt());
                t.putString("seen", b.seen());
                t.putLong("paidAt", b.paidAt());
            }
            list.add(t);
        }
        return list;
    }

    private static Bounty<CompoundTag> bounty(CompoundTag t) {
        // the first 1.4 had bounties for chosen friends ("only"): keep their names off the board.
        // boards from before 1.4 only had kills, and don't say so
        Kind kind = t.contains("kind") ? Kind.valueOf(t.getString("kind")) : Kind.KILL;
        Job job = new Job(kind, t.hasUUID("target") ? person(t, "target") : null, t.getString("what"),
                t.contains("wanted") ? t.getString("wanted") : null, t.getInt("wantedCount"));
        Map<UUID, Integer> looted = new HashMap<>();
        for (Tag tag : t.getList("looted", Tag.TAG_COMPOUND)) {
            CompoundTag l = (CompoundTag) tag;
            looted.put(l.getUUID("who"), l.getInt("count"));
        }
        List<Hunter> hunters = new ArrayList<>();
        for (Tag tag : t.getList("waiting", Tag.TAG_COMPOUND)) {
            CompoundTag h = (CompoundTag) tag;
            hunters.add(new Hunter(person(h, "who"), h.contains("tag") ? h.getString("tag") : h.getString("whoName"),
                    h.getString("note"), h.getString("picture"), h.getBoolean("turnedDown")));
        }
        return new Bounty<>(t.getInt("id"), person(t, "poster"), job, t.getCompound("reward"), t.getString("label"),
                t.getLong("postedAt"), t.getBoolean("anonymous") || t.contains("only"), hunters, looted,
                t.hasUUID("claimer") ? person(t, "claimer") : null, t.getLong("claimedAt"),
                t.getString("seen"), t.hasUUID("claimer") && !t.contains("paidAt") ? -1 : t.getLong("paidAt"));
    }

    private static void person(CompoundTag t, String key, Person person) {
        t.putUUID(key, person.id());
        t.putString(key + "Name", person.name());
    }

    private static Person person(CompoundTag t, String key) {
        return new Person(t.getUUID(key), t.getString(key + "Name"));
    }
}

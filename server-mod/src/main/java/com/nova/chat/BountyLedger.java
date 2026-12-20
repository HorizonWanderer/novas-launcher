package com.nova.chat;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The rules of the bounty board, with no Minecraft in it so they can be tested on their own.
 * {@code R} is whatever a reward is. Every reward leaves the board the same way: it is owed to
 * someone, who collects it once they are there to take it.
 */
final class BountyLedger<R> {
    static final int OPEN_PER_POSTER = 5;
    static final int CLAIMED_KEPT = 20;
    static final int HUNTERS = 20;

    private static final SecureRandom RANDOM = new SecureRandom();

    record Person(UUID id, String name) {}

    /**
     * Somebody who says they've done a task. {@code tag} is what the poster calls them: a name, or a
     * number if it's anonymous. {@code note} and {@code picture} are their proof, either may be empty.
     * Someone turned down stays listed, so that others can judge for themselves.
     */
    record Hunter(Person who, String tag, String note, String picture, boolean turnedDown) {}

    enum Kind {
        /** Kill the target. Pays by itself. */
        KILL,
        /** Hand over some items, from anywhere. */
        FETCH,
        /** Hand over some items that came off the target's body. */
        LOOT,
        /** Anything the server can't see for itself. The poster says when it's done. */
        TASK
    }

    /** {@code what} is the item's name, or the task in words. {@code target} and {@code item} are null where they don't apply. */
    record Job(Kind kind, Person target, String what, String item, int count) {
        static Job kill(Person target) {
            return new Job(Kind.KILL, target, "", null, 0);
        }

        String title() {
            return switch (kind) {
                case KILL -> "Kill " + target.name();
                case FETCH -> "Bring " + count + " × " + what;
                case LOOT -> "Bring " + count + " × " + what + " off " + target.name() + "'s body";
                case TASK -> what;
            };
        }
    }

    /**
     * Nobody may learn who posted an {@code anonymous} bounty or who earned it, each other included.
     * {@code hunters} say they've done a task (once it's paid, only the one who was), {@code looted} is
     * how many of the item each person has had off the body. {@code claimer} is null while the bounty is
     * open. {@code seen} is how the server knows it was done, without names if it's anonymous.
     * {@code paidAt} is when the claimer really got the reward: 0 is not yet, -1 is that nobody wrote it down.
     */
    record Bounty<R>(int id, Person poster, Job job, R reward, String label, long postedAt, boolean anonymous,
                     List<Hunter> hunters, Map<UUID, Integer> looted, Person claimer, long claimedAt, String seen, long paidAt) {

        /** Those the poster still has to answer. */
        List<Hunter> waiting() {
            return hunters.stream().filter(h -> !h.turnedDown()).toList();
        }

        boolean canBeEarnedBy(UUID who) {
            return !poster.id().equals(who) && (job.target() == null || !job.target().id().equals(who));
        }
    }

    final List<Bounty<R>> open = new ArrayList<>();
    /** Newest first. */
    final LinkedList<Bounty<R>> claimed = new LinkedList<>();
    final Map<UUID, List<R>> owed = new LinkedHashMap<>();
    int nextId = 1;

    /** Why this bounty can't be posted, or null. Ask before taking the reward off anyone. */
    String refusal(Person poster, Job job) {
        if (job.target() != null && poster.id().equals(job.target().id())) return "You can't put a bounty on yourself.";
        if (open.stream().filter(b -> b.poster().id().equals(poster.id())).count() >= OPEN_PER_POSTER) {
            return "You already have " + OPEN_PER_POSTER + " bounties up. Cancel one first.";
        }
        return null;
    }

    Bounty<R> post(Person poster, Job job, boolean anonymous, R reward, String label, long now) {
        Bounty<R> bounty = new Bounty<>(nextId++, poster, job, reward, label, now, anonymous,
                new ArrayList<>(), new HashMap<>(), null, 0, "", 0);
        open.add(bounty);
        return bounty;
    }

    Bounty<R> find(int id) {
        return open.stream().filter(b -> b.id() == id).findFirst().orElse(null);
    }

    /** Takes a bounty down and owes the reward back to whoever posted it. Says why not, or null. */
    String cancel(Bounty<R> bounty) {
        // the house is already on fire
        if (!bounty.waiting().isEmpty()) {
            return (bounty.anonymous() ? "Somebody" : bounty.waiting().getFirst().tag()) + " says it's done. Approve or deny that first.";
        }
        if (open.remove(bounty)) owe(bounty.poster().id(), bounty.reward());
        return null;
    }

    Hunter by(Bounty<R> b, UUID who) {
        return b.hunters().stream().filter(h -> h.who().id().equals(who)).findFirst().orElse(null);
    }

    /** {@code who} says they've done a task, or says it again with better proof. Null if too many others do. */
    Hunter claim(Bounty<R> b, Person who, String note, String picture) {
        Hunter before = by(b, who.id());
        if (before != null) {
            Hunter now = new Hunter(who, before.tag(), note.isEmpty() ? before.note() : note, picture.isEmpty() ? before.picture() : picture, false);
            b.hunters().set(b.hunters().indexOf(before), now);
            return now;
        }
        if (b.hunters().size() >= HUNTERS) return null;
        String tag = who.name();
        if (b.anonymous()) {
            do {
                tag = String.valueOf(1000 + RANDOM.nextInt(9000));
            } while (tagged(b, tag) != null);
        }
        Hunter hunter = new Hunter(who, tag, note, picture, false);
        b.hunters().add(hunter);
        return hunter;
    }

    void turnDown(Bounty<R> b, Hunter h) {
        b.hunters().set(b.hunters().indexOf(h), new Hunter(h.who(), h.tag(), h.note(), h.picture(), true));
    }

    Hunter tagged(Bounty<R> b, String tag) {
        return b.hunters().stream().filter(h -> h.tag().equalsIgnoreCase(tag)).findFirst().orElse(null);
    }

    /**
     * Whether it has to stay quiet who killed this person. Not only when it pays: if the killer turned
     * out not to be paid, everybody would know that they're the one who posted it.
     */
    boolean huntedInSecret(UUID victim) {
        return open.stream().anyMatch(b -> b.anonymous() && b.job().target() != null && b.job().target().id().equals(victim));
    }

    /**
     * {@code killer} got {@code victim}: every bounty for killing them pays out, except ones the
     * killer posted, which stay up. If one of their hunts was anonymous then all of them are from now
     * on, or a public one paid by the same kill would name the killer.
     */
    List<Bounty<R>> killed(UUID victim, Person killer, String seen, long now) {
        List<Bounty<R>> won = new ArrayList<>();
        boolean secret = huntedInSecret(victim);
        for (Bounty<R> b : List.copyOf(open)) {
            if (b.job().kind() != Kind.KILL || !b.job().target().id().equals(victim) || !b.canBeEarnedBy(killer.id())) continue;
            won.add(finish(b, killer, seen, secret, now));
        }
        return won;
    }

    /**
     * Somebody took some of an item off a body (or put it back, if {@code count} is negative).
     * Answers the bounties they now have enough for.
     */
    List<Bounty<R>> looted(UUID victim, UUID by, String item, int count) {
        List<Bounty<R>> enough = new ArrayList<>();
        for (Bounty<R> b : open) {
            Job job = b.job();
            if (job.kind() != Kind.LOOT || !job.target().id().equals(victim) || !job.item().equals(item) || !b.canBeEarnedBy(by)) continue;
            int before = b.looted().getOrDefault(by, 0);
            b.looted().put(by, before + count);
            if (before < job.count() && before + count >= job.count()) enough.add(b);
        }
        return enough;
    }

    /** {@code who} has earned an open bounty. */
    Bounty<R> finish(Bounty<R> b, Person who, String seen, long now) {
        return finish(b, who, seen, false, now);
    }

    private Bounty<R> finish(Bounty<R> b, Person who, String seen, boolean secret, long now) {
        if (!open.remove(b)) throw new IllegalStateException("Bounty " + b.id() + " isn't open");
        Bounty<R> done = new Bounty<>(b.id(), b.poster(), b.job(), b.reward(), b.label(), b.postedAt(), b.anonymous() || secret,
                new ArrayList<>(b.hunters().stream().filter(h -> h.who().id().equals(who.id())).toList()), new HashMap<>(), who, now, seen, 0);
        claimed.addFirst(done);
        while (claimed.size() > CLAIMED_KEPT) claimed.removeLast();
        owe(who.id(), b.reward());
        return done;
    }

    /** The reward of a claimed bounty has reached the claimer. Says whether there is such a bounty. */
    boolean paid(int id, long now) {
        for (Bounty<R> b : claimed) {
            if (b.id() != id || b.paidAt() != 0) continue;
            claimed.set(claimed.indexOf(b), new Bounty<>(b.id(), b.poster(), b.job(), b.reward(), b.label(), b.postedAt(), b.anonymous(),
                    b.hunters(), b.looted(), b.claimer(), b.claimedAt(), b.seen(), now));
            return true;
        }
        return false;
    }

    void owe(UUID who, R reward) {
        owed.computeIfAbsent(who, id -> new ArrayList<>()).add(reward);
    }

    /** Hands over everything owed to someone, and forgets it. */
    List<R> collect(UUID who) {
        List<R> rewards = owed.remove(who);
        return rewards == null ? List.of() : rewards;
    }
}

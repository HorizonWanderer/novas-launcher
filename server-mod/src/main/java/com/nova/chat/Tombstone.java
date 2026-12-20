package com.nova.chat;

import com.nova.chat.BountyLedger.Person;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** One death as everyone sees it, and the rules for its epitaph. No Minecraft in here. */
final class Tombstone {
    /** {@code OPEN}: the belongings are still out there. */
    enum Fate { NOTHING_LOST, OPEN, RECOVERED, LOST }

    record Comment(int id, Person by, String text, long at) {}

    static final int EPITAPH_LENGTH = 100, COMMENT_LENGTH = 160, COMMENTS = 25;
    static final int TIERS = 5;

    final int id;
    final Person who;
    final String cause, place;
    final long at;
    /** How much was lost, 0 (nothing) to 4 (everything). Never which items: that would be bait. */
    final int tier;
    String epitaph;
    Fate fate;
    long settledAt;
    final Map<UUID, Boolean> votes = new LinkedHashMap<>(); // true is up
    final List<Comment> comments = new ArrayList<>();
    int nextComment = 1;
    /** Not public. Null once the fate is settled. */
    Run run;

    Tombstone(int id, Person who, String cause, String place, long at, int tier, String epitaph, Fate fate) {
        this.id = id;
        this.who = who;
        this.cause = cause;
        this.place = place;
        this.at = at;
        this.tier = tier;
        this.epitaph = epitaph;
        this.fate = fate;
    }

    static int tier(int stacks, double worth) {
        return stacks == 0 ? 0 : worth < 6 ? 1 : worth < 30 ? 2 : worth < 60 ? 3 : 4;
    }

    void settle(Fate fate, long now) {
        this.fate = fate;
        settledAt = now;
        run = null;
    }

    // These answer why not, or null when it's done.

    String rewrite(UUID by, String text) {
        if (!by.equals(who.id())) return "Only " + who.name() + " can rewrite that epitaph.";
        text = tidy(text, EPITAPH_LENGTH);
        if (text.isEmpty()) return "An epitaph needs some words.";
        if (text.equals(epitaph)) return null;
        epitaph = text;
        votes.clear(); // those were for the old words
        return null;
    }

    /** {@code vote} is above 0 for up, below 0 for down, 0 to take it back. */
    String vote(UUID by, int vote) {
        if (by.equals(who.id())) return "You can't vote on your own epitaph.";
        if (vote == 0) votes.remove(by);
        else votes.put(by, vote > 0);
        return null;
    }

    String comment(Person by, String text, long now) {
        text = tidy(text, COMMENT_LENGTH);
        if (text.isEmpty()) return "Write something first.";
        if (comments.size() >= COMMENTS) return "There's no room left on this tombstone.";
        comments.add(new Comment(nextComment++, by, text, now));
        return null;
    }

    String uncomment(UUID by, boolean operator, int comment) {
        for (Comment c : comments) {
            if (c.id() != comment) continue;
            if (!operator && !c.by().id().equals(by)) return "That comment isn't yours.";
            comments.remove(c);
            return null;
        }
        return null; // somebody beat us to it
    }

    int votes(boolean up) {
        return (int) votes.values().stream().filter(v -> v == up).count();
    }

    static String tidy(String text, int most) {
        text = text.replaceAll("[\\p{Cntrl}§]", " ").strip();
        if (text.length() <= most) return text;
        // not through the middle of an emoji
        return text.substring(0, Character.isHighSurrogate(text.charAt(most - 1)) ? most - 1 : most);
    }
}

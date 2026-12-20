package com.nova.chat;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * What a dead player left behind and where it is. Only they are ever told. No Minecraft in here, so
 * the bookkeeping can be tested on its own.
 *
 * Belongings are counted in stacks. They sit in a corpse, or lie loose as items, each of which is
 * worth some number of those stacks (a corpse that times out spills its stacks in pieces).
 */
final class Run {
    String dimension;
    int x, y, z;
    /** The ground around the death, MAP x MAP blocks of RGB565, north at the top. */
    static final int MAP = 96;
    int mapX, mapZ; // the north-west corner
    byte[] map = new byte[0];

    UUID corpse; // null once the belongings lie loose
    final Map<UUID, Double> loose = new LinkedHashMap<>();
    double total, taken, inCorpse;

    /** Ticks until it's gone, or -1 for never. Time only passes while somebody is near: {@code ticking}. */
    int left = -1;
    boolean ticking;
    boolean moved; // since its owner was last told

    /** The corpse now holds this many stacks; {@code owner} says whether its owner is the one at it. */
    void corpseHolds(int stacks, boolean owner) {
        if (owner && stacks < inCorpse) taken += inCorpse - stacks;
        inCorpse = stacks;
    }

    /** The corpse is gone and whatever it still held fell out as these items. */
    void spilled(Iterable<UUID> items) {
        int pieces = 0;
        for (UUID ignored : items) pieces++;
        for (UUID item : items) loose.put(item, inCorpse / pieces);
        inCorpse = 0;
        corpse = null;
    }

    void pickedUp(UUID item, boolean owner) {
        Double worth = loose.remove(item);
        if (owner && worth != null) taken += worth;
    }

    void merged(UUID item, UUID into) {
        Double worth = loose.remove(item);
        if (worth != null) loose.merge(into, worth, Double::sum);
    }

    boolean nothingLeft() {
        return inCorpse <= 0 && loose.isEmpty();
    }

    /** Half is enough: people leave the cobblestone behind. */
    boolean recovered() {
        return taken * 2 >= total - 1e-6;
    }
}

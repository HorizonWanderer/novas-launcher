package com.nova.chat;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;

/**
 * Sees who takes what out of the Corpse mod's corpses: while somebody has one open, whatever goes
 * missing from it and turns up on them in the same tick.
 */
final class Looting {
    interface Listener {
        /** {@code count} is negative when they put some back. */
        void looted(UUID victim, ServerPlayer by, Item item, int count);
    }

    private record Seen(Entity corpse, Map<Item, Integer> inside, Map<Item, Integer> carried) {}

    private final Listener listener;
    private Map<UUID, Seen> last = new HashMap<>();

    Looting(Listener listener) {
        this.listener = listener;
    }

    void tick(MinecraftServer server) {
        Map<UUID, Seen> now = new HashMap<>();
        for (ServerPlayer player : server.getPlayerList().getPlayers()) {
            Seen before = last.get(player.getUUID());
            if (before != null) compare(player, before); // also once more after they've closed it
            Entity corpse = Corpses.open(player);
            if (corpse == null) continue;
            Map<Item, Integer> inside = inside(corpse);
            if (inside != null) now.put(player.getUUID(), new Seen(corpse, inside, carried(player)));
        }
        last = now;
    }

    private void compare(ServerPlayer player, Seen before) {
        Map<Item, Integer> inside = inside(before.corpse);
        UUID victim = Corpses.owner(before.corpse);
        if (inside == null || victim == null || inside.equals(before.inside)) return;
        Map<Item, Integer> carried = carried(player);
        Set<Item> items = new HashSet<>(before.inside.keySet());
        items.addAll(inside.keySet());
        for (Item item : items) {
            int count = moved(before.inside.getOrDefault(item, 0) - inside.getOrDefault(item, 0),
                    carried.getOrDefault(item, 0) - before.carried.getOrDefault(item, 0));
            if (count != 0) listener.looted(victim, player, item, count);
        }
    }

    /** With two people at one corpse, only what reached this one counts as theirs. */
    static int moved(int left, int arrived) {
        return left > 0 && arrived > 0 ? Math.min(left, arrived) : left < 0 && arrived < 0 ? Math.max(left, arrived) : 0;
    }

    private static Map<Item, Integer> inside(Entity corpse) {
        List<ItemStack> items = Corpses.items(corpse);
        if (items == null) return null;
        Map<Item, Integer> count = new HashMap<>();
        items.forEach(stack -> count.merge(stack.getItem(), stack.getCount(), Integer::sum));
        return count;
    }

    private static Map<Item, Integer> carried(ServerPlayer player) {
        Map<Item, Integer> count = new HashMap<>();
        for (int i = 0; i < player.getInventory().getContainerSize(); i++) {
            ItemStack stack = player.getInventory().getItem(i);
            if (!stack.isEmpty()) count.merge(stack.getItem(), stack.getCount(), Integer::sum);
        }
        ItemStack held = player.containerMenu.getCarried(); // on the mouse
        if (!held.isEmpty()) count.merge(held.getItem(), held.getCount(), Integer::sum);
        return count;
    }
}

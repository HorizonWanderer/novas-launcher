package com.nova.chat;

import java.lang.reflect.Field;
import java.util.List;
import java.util.UUID;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.neoforged.neoforge.common.ModConfigSpec;

/**
 * The pack's Corpse mod (henkelmax), read by reflection so that Nova Chat also runs without it.
 * If a future version of it looks different, deaths still get tombstones, only without the run.
 */
final class Corpses {
    private static final ResourceLocation CORPSE = ResourceLocation.fromNamespaceAndPath("corpse", "corpse");
    private static boolean broken;

    private Corpses() {}

    static boolean is(Entity entity) {
        return BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).equals(CORPSE);
    }

    private static Object call(Object on, String method) throws ReflectiveOperationException {
        return on.getClass().getMethod(method).invoke(on);
    }

    /** Whose corpse this is, or null. */
    static UUID owner(Entity corpse) {
        try {
            return (UUID) call(call(corpse, "getDeath"), "getPlayerUUID");
        } catch (ReflectiveOperationException | RuntimeException e) {
            return trouble(e, null);
        }
    }

    /** What is still in it. Null if we can't tell. */
    @SuppressWarnings("unchecked")
    static List<ItemStack> items(Entity corpse) {
        try {
            return ((List<ItemStack>) call(call(corpse, "getDeath"), "getAllItems"))
                    .stream().filter(stack -> !stack.isEmpty()).toList();
        } catch (ReflectiveOperationException | RuntimeException e) {
            return trouble(e, null);
        }
    }

    /** Ticks until it goes even with things in it, or -1 if the server's settings say never. */
    static int left(Entity corpse) {
        try {
            Class<?> mod = Class.forName("de.maxhenkel.corpse.Main", true, corpse.getClass().getClassLoader());
            Object config = mod.getField("SERVER_CONFIG").get(null);
            Object limit = config.getClass().getField("corpseForceDespawnTime").get(config);
            int ticks = ((ModConfigSpec.IntValue) limit).get();
            if (ticks <= 0) return -1;
            Field age = corpse.getClass().getDeclaredField("age");
            age.setAccessible(true);
            return Math.max(0, ticks - age.getInt(corpse));
        } catch (ReflectiveOperationException | RuntimeException e) {
            return trouble(e, -1);
        }
    }

    /** The corpse this player has open, or null. Looking through the death history isn't having one open. */
    static Entity open(Player player) {
        if (!player.containerMenu.getClass().getName().startsWith("de.maxhenkel.corpse.")) return null;
        try {
            Entity corpse = (Entity) call(player.containerMenu, "getCorpse");
            return corpse != null && player.level().getEntity(corpse.getId()) == corpse ? corpse : null;
        } catch (ReflectiveOperationException | RuntimeException e) {
            return trouble(e, null);
        }
    }

    private static <T> T trouble(Exception e, T instead) {
        if (!broken) NovaChatMod.LOG.warn("Can't read this version of the Corpse mod, so corpse runs won't show", e);
        broken = true;
        return instead;
    }
}

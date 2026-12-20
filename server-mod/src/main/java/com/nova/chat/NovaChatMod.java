package com.nova.chat;

import net.minecraft.advancements.DisplayInfo;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.GameRules;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.EventPriority;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.RegisterCommandsEvent;
import net.neoforged.neoforge.event.ServerChatEvent;
import net.neoforged.neoforge.event.entity.EntityJoinLevelEvent;
import net.neoforged.neoforge.event.entity.EntityLeaveLevelEvent;
import net.neoforged.neoforge.event.entity.living.LivingDeathEvent;
import net.neoforged.neoforge.event.entity.living.LivingDropsEvent;
import net.neoforged.neoforge.event.entity.player.AdvancementEvent;
import net.neoforged.neoforge.event.entity.player.ItemEntityPickupEvent;
import net.neoforged.neoforge.event.entity.player.PlayerEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import net.neoforged.neoforge.event.tick.ServerTickEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Lets people read and write the server's chat from Nova's Launcher, runs the bounty board and
 * keeps the graveyard. Server side only: players don't need this mod.
 */
@Mod(value = "novachat", dist = Dist.DEDICATED_SERVER)
public final class NovaChatMod {
    static final Logger LOG = LoggerFactory.getLogger("Nova Chat");

    private ChatGateway gateway;
    private final Countdown countdown = new Countdown(text -> {
        if (gateway != null) gateway.line("system", null, text);
    });

    private final BountyBoard bounties = new BountyBoard(
            () -> { if (gateway != null) gateway.bounties(); },
            text -> { if (gateway != null) gateway.line("system", null, text); });

    private final Graveyard graveyard = new Graveyard(bounties);
    private final Looting looting = new Looting(bounties);

    public NovaChatMod() {
        NeoForge.EVENT_BUS.addListener(RegisterCommandsEvent.class, event -> bounties.register(event.getDispatcher(), event.getBuildContext()));
        // LOWEST: a death that another mod calls off never reaches us
        NeoForge.EVENT_BUS.addListener(EventPriority.LOWEST, false, LivingDeathEvent.class, event -> {
            if (!(event.getEntity() instanceof ServerPlayer player)) return;
            bounties.died(player, event.getSource().getEntity());
            graveyard.died(player, event.getSource().getMsgId());
        });
        NeoForge.EVENT_BUS.addListener(EventPriority.LOWEST, false, LivingDropsEvent.class, event -> {
            if (event.getEntity() instanceof ServerPlayer player) graveyard.dropped(player, event.getDrops());
        });
        NeoForge.EVENT_BUS.addListener(EntityJoinLevelEvent.class, event -> graveyard.appeared(event.getEntity()));
        NeoForge.EVENT_BUS.addListener(EntityLeaveLevelEvent.class, event -> graveyard.vanished(event.getEntity()));
        // HIGHEST: before anything (a backpack, say) takes the item instead of the inventory
        NeoForge.EVENT_BUS.addListener(EventPriority.HIGHEST, false, ItemEntityPickupEvent.Pre.class,
                event -> graveyard.reachedFor(event.getItemEntity(), event.getPlayer()));
        NeoForge.EVENT_BUS.addListener(ServerTickEvent.Post.class, event -> {
            graveyard.tick();
            looting.tick(event.getServer());
        });
        NeoForge.EVENT_BUS.addListener(PlayerEvent.PlayerLoggedInEvent.class, event -> {
            if (event.getEntity() instanceof ServerPlayer player) bounties.joined(player);
        });
        NeoForge.EVENT_BUS.addListener(PlayerEvent.PlayerRespawnEvent.class, event -> {
            if (event.getEntity() instanceof ServerPlayer player) bounties.deliver(player);
        });
        NeoForge.EVENT_BUS.addListener(RegisterCommandsEvent.class, event -> countdown.register(event.getDispatcher()));
        NeoForge.EVENT_BUS.addListener(ServerTickEvent.Post.class, event -> countdown.tick(event.getServer()));
        NeoForge.EVENT_BUS.addListener(ServerStartedEvent.class, event -> {
            try {
                gateway = new ChatGateway(event.getServer(), graveyard, bounties);
                graveyard.start(event.getServer(), gateway);
                gateway.install();
                LOG.info("Launcher chat is listening on the Minecraft port");
            } catch (Exception e) {
                // chat is an extra: never take the server down with it
                gateway = null;
                graveyard.stop();
                LOG.error("Launcher chat could not start", e);
            }
        });
        NeoForge.EVENT_BUS.addListener(ServerStoppingEvent.class, event -> {
            countdown.reset();
            graveyard.stop();
            if (gateway != null) gateway.close();
            gateway = null;
        });

        // LOWEST: by then other mods have had their say, and cancelled chat never reaches us
        NeoForge.EVENT_BUS.addListener(EventPriority.LOWEST, false, ServerChatEvent.class, event -> {
            if (gateway != null) gateway.line("chat", event.getPlayer().getGameProfile(), event.getRawText());
        });
        NeoForge.EVENT_BUS.addListener(PlayerEvent.PlayerLoggedInEvent.class, event -> {
            if (gateway == null || !(event.getEntity() instanceof ServerPlayer player)) return;
            gateway.line("join", player.getGameProfile(), player.getGameProfile().getName() + " joined the game");
            gateway.playersChanged(null);
        });
        NeoForge.EVENT_BUS.addListener(PlayerEvent.PlayerLoggedOutEvent.class, event -> {
            if (gateway == null || !(event.getEntity() instanceof ServerPlayer player)) return;
            gateway.line("leave", player.getGameProfile(), player.getGameProfile().getName() + " left the game");
            gateway.playersChanged(player);
        });
        NeoForge.EVENT_BUS.addListener(EventPriority.LOWEST, false, LivingDeathEvent.class, event -> {
            if (gateway == null || !(event.getEntity() instanceof ServerPlayer player)) return;
            if (!player.serverLevel().getGameRules().getBoolean(GameRules.RULE_SHOWDEATHMESSAGES)) return;
            gateway.line("death", player.getGameProfile(), player.getCombatTracker().getDeathMessage().getString());
        });
        NeoForge.EVENT_BUS.addListener(AdvancementEvent.AdvancementEarnEvent.class, event -> {
            if (gateway == null || !(event.getEntity() instanceof ServerPlayer player)) return;
            if (!player.serverLevel().getGameRules().getBoolean(GameRules.RULE_ANNOUNCE_ADVANCEMENTS)) return;
            DisplayInfo display = event.getAdvancement().value().display().orElse(null);
            if (display == null || !display.shouldAnnounceChat()) return;
            String name = player.getGameProfile().getName();
            gateway.line("advancement", player.getGameProfile(),
                    name + " has made the advancement [" + display.getTitle().getString() + "]");
        });
    }
}

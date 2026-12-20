package com.nova.chat;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.authlib.GameProfile;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.IntegerArgumentType;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.ArgumentBuilder;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.builder.RequiredArgumentBuilder;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.nova.chat.BountyLedger.Bounty;
import com.nova.chat.BountyLedger.Hunter;
import com.nova.chat.BountyLedger.Job;
import com.nova.chat.BountyLedger.Kind;
import com.nova.chat.BountyLedger.Person;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandBuildContext;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.commands.SharedSuggestionProvider;
import net.minecraft.commands.arguments.GameProfileArgument;
import net.minecraft.commands.arguments.item.ItemArgument;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.storage.LevelResource;
import net.neoforged.neoforge.common.util.FakePlayer;
import net.neoforged.neoforge.items.ItemHandlerHelper;

/**
 * The {@code /bounty} command. Whatever is in your hand becomes the reward, and the server holds it
 * until somebody has done the job: killed a player (it sees that itself), handed over some items,
 * or done something only the poster can judge.
 *
 * Everyone sees an anonymous bounty, but never who posted it or who earned it: not in chat, the
 * launcher, an error message or the server log, and not the two of them about each other. That goes
 * for operators and the console too. The names are only in the world's save, to pay the right people.
 */
final class BountyBoard implements Looting.Listener {
    private static final int TASK_LENGTH = 120;

    private final Runnable changed;          // launchers need the board again
    private final Consumer<String> alsoTell; // the launcher chat

    BountyBoard(Runnable changed, Consumer<String> alsoTell) {
        this.changed = changed;
        this.alsoTell = alsoTell;
    }

    // ───────────── the command ─────────────

    void register(CommandDispatcher<CommandSourceStack> dispatcher, CommandBuildContext build) {
        LiteralArgumentBuilder<CommandSourceStack> bounty = Commands.literal("bounty").executes(c -> show(c.getSource()))
                .then(Commands.literal("list").executes(c -> show(c.getSource())))
                .then(Commands.literal("post").then(killArguments()))
                .then(Commands.literal("claim").then(number().executes(this::claim)))
                .then(Commands.literal("approve").then(number().executes(c -> judge(c, true))
                        .then(name().executes(c -> judge(c, true)))))
                .then(Commands.literal("deny").then(number().executes(c -> judge(c, false))
                        .then(name().executes(c -> judge(c, false)))))
                .then(Commands.literal("cancel").then(number().executes(this::cancel)));
        jobs(bounty, build);
        bounty.then(jobs(Commands.literal("anonymous"), build));
        dispatcher.register(bounty);
    }

    private <T extends ArgumentBuilder<CommandSourceStack, T>> T jobs(T node, CommandBuildContext build) {
        return node
                .then(Commands.literal("kill").then(killArguments()))
                .then(Commands.literal("fetch").then(withCount(Commands.argument("item", ItemArgument.item(build)), Kind.FETCH)))
                .then(Commands.literal("loot").then(player("player")
                        .then(withCount(Commands.argument("item", ItemArgument.item(build)), Kind.LOOT))))
                .then(Commands.literal("task").then(Commands.argument("what", StringArgumentType.greedyString())
                        .executes(c -> post(c, Kind.TASK))));
    }

    private RequiredArgumentBuilder<CommandSourceStack, ?> killArguments() {
        return player("player").executes(c -> post(c, Kind.KILL))
                .then(amount("reward").executes(c -> post(c, Kind.KILL)));
    }

    /** {@code <item> [how many] [how much of the reward]} */
    private RequiredArgumentBuilder<CommandSourceStack, ?> withCount(RequiredArgumentBuilder<CommandSourceStack, ?> item, Kind kind) {
        return item.executes(c -> post(c, kind))
                .then(amount("count").executes(c -> post(c, kind))
                        .then(amount("reward").executes(c -> post(c, kind))));
    }

    private static RequiredArgumentBuilder<CommandSourceStack, ?> amount(String name) {
        return Commands.argument(name, IntegerArgumentType.integer(1, 2304));
    }

    private static RequiredArgumentBuilder<CommandSourceStack, Integer> number() {
        return Commands.argument("number", IntegerArgumentType.integer(1));
    }

    private static RequiredArgumentBuilder<CommandSourceStack, String> name() {
        return Commands.argument("name", StringArgumentType.word());
    }

    private static RequiredArgumentBuilder<CommandSourceStack, GameProfileArgument.Result> player(String name) {
        return Commands.argument(name, GameProfileArgument.gameProfile()).suggests((context, builder) ->
                SharedSuggestionProvider.suggest(context.getSource().getOnlinePlayerNames(), builder));
    }

    private static boolean has(CommandContext<CommandSourceStack> context, String word) {
        return context.getNodes().stream().anyMatch(n -> n.getNode().getName().equals(word));
    }

    private static int number(CommandContext<CommandSourceStack> context, String argument, int otherwise) {
        return has(context, argument) ? IntegerArgumentType.getInteger(context, argument) : otherwise;
    }

    /** The player somebody named, or null after saying what's wrong. */
    private static Person named(CommandContext<CommandSourceStack> context, String argument) throws CommandSyntaxException {
        MinecraftServer server = context.getSource().getServer();
        Collection<GameProfile> found = GameProfileArgument.getGameProfiles(context, argument);
        if (found.size() != 1) {
            fail(context.getSource(), "Name one player.");
            return null;
        }
        GameProfile profile = found.iterator().next();
        // a typo can still be somebody's real account, so it has to be someone who has played here
        if (server.getPlayerList().getPlayer(profile.getId()) == null
                && !Files.exists(server.getWorldPath(LevelResource.PLAYER_DATA_DIR).resolve(profile.getId() + ".dat"))) {
            fail(context.getSource(), profile.getName() + " has never played on this server.");
            return null;
        }
        return person(profile);
    }

    // ───────────── putting one up ─────────────

    private int post(CommandContext<CommandSourceStack> context, Kind kind) throws CommandSyntaxException {
        CommandSourceStack source = context.getSource();
        ServerPlayer player = source.getPlayerOrException();
        Person target = null;
        if (kind == Kind.KILL || kind == Kind.LOOT) {
            target = named(context, "player");
            if (target == null) return 0;
        }
        Job job;
        if (kind == Kind.KILL) {
            job = Job.kill(target);
        } else if (kind == Kind.TASK) {
            job = task(StringArgumentType.getString(context, "what"));
            if (job == null) return fail(source, "Say what needs doing.");
        } else {
            ItemStack wanted = ItemArgument.getItem(context, "item").createItemStack(1, false);
            if (wanted.isEmpty() || !wanted.isComponentsPatchEmpty()) return fail(source, "Ask for a plain item, without any [extras].");
            job = items(kind, target, wanted.getItem(), number(context, "count", 1));
        }

        ItemStack held = player.getMainHandItem();
        if (held.isEmpty()) return fail(source, "Hold the reward in your hand, then run this again.");
        String refused = post(player, job, has(context, "anonymous"), held, number(context, "reward", held.getCount()));
        return refused == null ? 1 : fail(source, refused);
    }

    /** Null if there's nothing left of it. */
    static Job task(String words) {
        String what = Tombstone.tidy(words, TASK_LENGTH);
        return what.isEmpty() ? null : new Job(Kind.TASK, null, what, null, 0);
    }

    static Job items(Kind kind, Person target, Item item, int count) {
        return new Job(kind, target, item.getName(new ItemStack(item)).getString(), id(item), count);
    }

    /** The item's real name: an anvil can call a dirt block "Netherite Ingot". */
    static String called(ItemStack stack) {
        return stack.getItem().getName(stack).getString() + (stack.isEnchanted() ? " (enchanted)" : "");
    }

    /** How many of exactly this they have. */
    static int carried(ServerPlayer player, ItemStack sort) {
        int have = 0;
        for (ItemStack stack : player.getInventory().items) {
            if (ItemStack.isSameItemSameComponents(stack, sort)) have += stack.getCount();
        }
        return have;
    }

    /** Takes {@code count} like {@code from} out of their inventory, that stack first, and puts the bounty up. Says why not, or null. */
    String post(ServerPlayer player, Job job, boolean anonymous, ItemStack from, int count) {
        MinecraftServer server = player.server;
        BountyData data = BountyData.of(server);
        Person poster = person(player.getGameProfile());
        String refused = data.ledger.refusal(poster, job);
        if (refused != null) return refused;
        ItemStack sort = from.copyWithCount(1);
        int have = carried(player, sort);
        if (have < count) return "You only have " + have + " of the reward.";

        String label = count + " × " + called(sort);
        CompoundTag reward = pack(server, sort, count);
        int left = count - take(from, count);
        for (ItemStack stack : player.getInventory().items) {
            if (left > 0 && ItemStack.isSameItemSameComponents(stack, sort)) left -= take(stack, left);
        }
        Bounty<CompoundTag> b = data.ledger.post(poster, job, anonymous, reward, label, System.currentTimeMillis());
        save(data);
        reward.putInt("bounty", b.id()); // so that its receipt can say when it was paid out
        tell(server, (anonymous ? "New anonymous bounty: " : "New bounty from " + poster.name() + ": ") + job.title() + ", for " + label + " (#" + b.id() + ").",
                job.kind() == Kind.KILL ? null : button("I've done it", "/bounty claim " + b.id(), false));
        return null;
    }

    private static CompoundTag pack(MinecraftServer server, ItemStack stack, int count) {
        CompoundTag packed = new CompoundTag();
        packed.put("item", stack.copyWithCount(1).save(server.registryAccess()));
        packed.putInt("count", count);
        return packed;
    }

    private static int take(ItemStack stack, int most) {
        int n = Math.min(stack.getCount(), most);
        stack.shrink(n);
        return n;
    }

    private int cancel(CommandContext<CommandSourceStack> context) {
        CommandSourceStack source = context.getSource();
        Bounty<CompoundTag> b = find(context);
        if (b == null) return 0;
        if (!canManage(source, b)) return fail(source, "Only " + poster(b) + " can cancel that one.");
        BountyData data = BountyData.of(source.getServer());
        String refused = data.ledger.cancel(b);
        if (refused != null) return fail(source, refused);
        save(data);
        tell(source.getServer(), "Bounty #" + b.id() + " was called off: " + b.job().title() + ".", null);
        deliver(source.getServer(), b.poster());
        return 1;
    }

    /** The open bounty they mean, or null after saying there's none. */
    private static Bounty<CompoundTag> find(CommandContext<CommandSourceStack> context) {
        CommandSourceStack source = context.getSource();
        int number = IntegerArgumentType.getInteger(context, "number");
        Bounty<CompoundTag> b = BountyData.of(source.getServer()).ledger.find(number);
        if (b != null) return b;
        fail(source, "There is no open bounty #" + number + ".");
        return null;
    }

    private static boolean isConsole(CommandSourceStack source) {
        return source.getPlayer() == null && source.hasPermission(4); // not a command block
    }

    private static boolean canManage(CommandSourceStack source, Bounty<CompoundTag> b) {
        ServerPlayer player = source.getPlayer();
        return isConsole(source) || player != null && player.getUUID().equals(b.poster().id()) || source.hasPermission(2);
    }

    /** What to call whoever posted it, to anybody else. */
    private static String poster(Bounty<CompoundTag> b) {
        return b.anonymous() ? "whoever posted it" : b.poster().name();
    }

    // ───────────── earning one ─────────────

    private int claim(CommandContext<CommandSourceStack> context) throws CommandSyntaxException {
        CommandSourceStack source = context.getSource();
        ServerPlayer player = source.getPlayerOrException();
        Bounty<CompoundTag> b = find(context);
        if (b == null) return 0;
        Job job = b.job();
        if (!b.canBeEarnedBy(player.getUUID())) {
            return fail(source, b.poster().id().equals(player.getUUID()) ? "That's your own bounty." : "That one's about you.");
        }
        if (!player.isAlive()) return fail(source, "Respawn first.");
        return switch (job.kind()) {
            case KILL -> fail(source, "That one pays by itself when you kill " + job.target().name() + ".");
            case TASK -> askPoster(source, b, person(player.getGameProfile()));
            case FETCH, LOOT -> handOver(source, b, player);
        };
    }

    private int askPoster(CommandSourceStack source, Bounty<CompoundTag> b, Person hunter) {
        Hunter before = BountyData.of(source.getServer()).ledger.by(b, hunter.id());
        if (before != null && !before.turnedDown()) return fail(source, "That's still up to " + poster(b) + ". You can add proof in Nova's Launcher.");
        String refused = done(source.getServer(), b, hunter, "", "");
        if (refused != null) return fail(source, refused);
        line(source, Component.literal("Got a screenshot? Add it as proof in Nova's Launcher, under Bounties.").withStyle(ChatFormatting.GRAY));
        return 1;
    }

    /** Somebody says they've done a task, with whatever proof they have. Says why not, or null. */
    String done(MinecraftServer server, Bounty<CompoundTag> b, Person by, String note, String picture) {
        BountyData data = BountyData.of(server);
        Hunter before = data.ledger.by(b, by.id());
        Hunter hunter = data.ledger.claim(b, by, note, picture);
        if (hunter == null) return "Too many people say they've done that one already.";
        save(data);
        sweep(server, data);
        if (before == null || before.turnedDown()) {
            tell(server, (b.anonymous() ? "Somebody" : by.name()) + " says it's done: " + b.job().title() + " (#" + b.id()
                    + "). Up to " + poster(b) + " now.", null);
        }
        ServerPlayer poster = server.getPlayerList().getPlayer(b.poster().id());
        if (poster != null) remind(poster, b);
        return null;
    }

    private static void sweep(MinecraftServer server, BountyData data) {
        BountyPictures.sweep(server, Stream.concat(data.ledger.open.stream(), data.ledger.claimed.stream())
                .flatMap(b -> b.hunters().stream()).map(Hunter::picture).collect(Collectors.toSet()));
    }

    private static void remind(ServerPlayer poster, Bounty<CompoundTag> b) {
        for (Hunter hunter : b.waiting()) {
            String rest = b.id() + " " + hunter.tag();
            String proof = (hunter.note().isEmpty() ? "" : "They say: \"" + hunter.note() + "\" ") + (hunter.picture().isEmpty() ? "" : "Their picture is in Nova's Launcher. ");
            poster.sendSystemMessage(Component.literal("Did " + (b.anonymous() ? "hunter " : "") + hunter.tag() + " do it? " + b.job().title() + " " + proof).withStyle(ChatFormatting.GOLD)
                    .append(button("Yes, pay " + b.label(), "/bounty approve " + rest, true)).append(" ")
                    .append(button("No", "/bounty deny " + rest, true)));
        }
    }

    private int judge(CommandContext<CommandSourceStack> context, boolean done) {
        CommandSourceStack source = context.getSource();
        Bounty<CompoundTag> b = find(context);
        if (b == null) return 0;
        if (!canManage(source, b)) return fail(source, "That's up to " + poster(b) + ".");
        if (b.waiting().isEmpty() && !has(context, "name")) return fail(source, "Nobody says they've done that one yet.");
        MinecraftServer server = source.getServer();
        BountyData data = BountyData.of(server);
        Hunter hunter;
        if (has(context, "name")) {
            String name = StringArgumentType.getString(context, "name");
            hunter = data.ledger.tagged(b, name);
            if (hunter == null) return fail(source, name + " hasn't said they've done it.");
        } else if (b.waiting().size() == 1) {
            hunter = b.waiting().getFirst();
        } else {
            return fail(source, "Say who: " + String.join(", ", b.waiting().stream().map(Hunter::tag).toList()) + ".");
        }
        ServerPlayer judge = source.getPlayer();
        String refused = judge(server, b, hunter, done, judge == null ? null : person(judge.getGameProfile()));
        return refused == null ? 1 : fail(source, refused);
    }

    /** Pays a hunter or turns them down. {@code judge} is null for the console. Says why not, or null. */
    String judge(MinecraftServer server, Bounty<CompoundTag> b, Hunter hunter, boolean done, Person judge) {
        // an operator doesn't get to pay themselves
        if (judge != null && judge.id().equals(hunter.who().id())) return "That's up to " + poster(b) + ".";
        BountyData data = BountyData.of(server);
        if (done) {
            boolean own = judge != null && judge.id().equals(b.poster().id());
            pay(server, data, b, hunter.who(), "Approved by " + (own ? poster(b) : judge == null || b.anonymous() ? "an operator" : "the operator " + judge.name()) + ".");
        } else {
            if (hunter.turnedDown()) return "They've already been turned down.";
            data.ledger.turnDown(b, hunter);
            save(data);
            tell(server, "Not done yet" + (b.anonymous() ? "" : ", " + hunter.tag()) + ": " + b.job().title() + " (#" + b.id() + ") is still open.", null);
        }
        return null;
    }

    /** Takes what was asked for off the hunter, for the poster. */
    private int handOver(CommandSourceStack source, Bounty<CompoundTag> b, ServerPlayer player) {
        Job job = b.job();
        boolean loot = job.kind() == Kind.LOOT;
        if (loot) {
            int looted = Math.max(0, b.looted().getOrDefault(player.getUUID(), 0));
            if (looted < job.count()) {
                return fail(source, "It has to come off " + job.target().name() + "'s body, and you've had " + looted + " of " + job.count() + ".");
            }
        }
        // whatever is in hand is on purpose. From the rest only plain ones, never somebody's enchanted sword.
        ItemStack held = player.getMainHandItem();
        List<ItemStack> give = new ArrayList<>();
        if (is(held, job) && (loot || !held.isDamaged())) give.add(held);
        for (ItemStack stack : player.getInventory().items) {
            if (stack != held && is(stack, job) && stack.isComponentsPatchEmpty()) give.add(stack);
        }
        int have = give.stream().mapToInt(ItemStack::getCount).sum();
        if (have < job.count()) {
            return fail(source, "You need " + job.count() + " × " + job.what() + " and have " + have
                    + ". Enchanted or named ones only count from your hand" + (loot ? "." : ", and worn ones don't count."));
        }
        MinecraftServer server = source.getServer();
        BountyData data = BountyData.of(server);
        int left = job.count();
        for (ItemStack stack : give) {
            if (left <= 0) break;
            ItemStack sort = stack.copyWithCount(1);
            int n = take(stack, left);
            data.ledger.owe(b.poster().id(), pack(server, sort, n));
            left -= n;
        }
        String goods = job.count() + " × " + job.what();
        pay(server, data, b, person(player.getGameProfile()), loot ? goods + " came off " + job.target().name() + "'s body, and the server handed it over."
                : "The server handed over " + goods + ".");
        deliver(server, b.poster());
        return 1;
    }

    private static boolean is(ItemStack stack, Job job) {
        return !stack.isEmpty() && id(stack.getItem()).equals(job.item());
    }

    static String id(Item item) {
        return BuiltInRegistries.ITEM.getKey(item).toString();
    }

    private void pay(MinecraftServer server, BountyData data, Bounty<CompoundTag> b, Person hunter, String seen) {
        Bounty<CompoundTag> done = data.ledger.finish(b, hunter, seen, System.currentTimeMillis());
        save(data);
        sweep(server, data);
        tellEarned(server, done);
        deliver(server, hunter);
    }

    private void tellEarned(MinecraftServer server, Bounty<CompoundTag> b) {
        tell(server, (b.anonymous() ? "Somebody earned " + b.label() : b.claimer().name() + " earned " + b.label() + " from " + b.poster().name()) + ": " + b.job().title() + ".", null);
    }

    /** Called for a player who has really died. {@code direct} is whoever the damage came from. */
    void died(ServerPlayer victim, Entity direct) {
        // the damage's owner, or failing that whoever vanilla credits (knocked off a cliff, say).
        // Machines that hit like a player (Create deployers) are not people, and can't collect.
        ServerPlayer killer = human(direct);
        if (killer == null) killer = human(victim.getKillCredit());
        if (killer == null) return;

        BountyData data = BountyData.of(victim.server);
        if (data.ledger.huntedInSecret(victim.getUUID())) hideKiller(victim);
        Person hunter = person(killer.getGameProfile());
        List<Bounty<CompoundTag>> won = data.ledger.killed(victim.getUUID(), hunter,
                victim.getCombatTracker().getDeathMessage().getString() + ".", System.currentTimeMillis());
        if (won.isEmpty()) return;
        save(data);
        for (Bounty<CompoundTag> b : won) tellEarned(victim.server, b);
        deliver(killer);
    }

    /** The death message names the killer, in chat, on the death screen and on the tombstone. This one wins over it. */
    private static void hideKiller(ServerPlayer victim) {
        victim.getCombatTracker().recordDamage(new DamageSource(victim.damageSources().generic().typeHolder()) {
            @Override
            public Component getLocalizedDeathMessage(LivingEntity dead) {
                return dead.getDisplayName().copy().append(" was killed by somebody");
            }
        }, 0);
    }

    private static ServerPlayer human(Entity entity) {
        return entity instanceof ServerPlayer player && !(entity instanceof FakePlayer) ? player : null;
    }

    @Override
    public void looted(UUID victim, ServerPlayer by, Item item, int count) {
        BountyData data = BountyData.of(by.server);
        if (data.ledger.open.stream().noneMatch(b -> b.job().kind() == Kind.LOOT)) return;
        List<Bounty<CompoundTag>> enough = data.ledger.looted(victim, by.getUUID(), id(item), count);
        data.setDirty();
        for (Bounty<CompoundTag> b : enough) {
            by.sendSystemMessage(Component.literal("That's what bounty #" + b.id() + " is after. ").withStyle(ChatFormatting.GOLD)
                    .append(button("Hand it over for " + b.label(), "/bounty claim " + b.id(), true)));
        }
    }

    // ───────────── handing things over ─────────────

    /** Somebody logged in: what they're owed, and what they still have to decide. */
    void joined(ServerPlayer player) {
        deliver(player);
        for (Bounty<CompoundTag> b : BountyData.of(player.server).ledger.open) {
            if (b.poster().id().equals(player.getUUID())) remind(player, b);
        }
    }

    private void deliver(MinecraftServer server, Person to) {
        ServerPlayer player = server.getPlayerList().getPlayer(to.id());
        if (player != null) deliver(player);
    }

    /**
     * Gives someone what the board owes them. Anything handed to a dead player is lost when they
     * respawn, so theirs waits for that (and an absent player's for their next login).
     */
    void deliver(ServerPlayer player) {
        if (!player.isAlive()) return;
        BountyData data = BountyData.of(player.server);
        List<CompoundTag> rewards = data.ledger.collect(player.getUUID());
        if (rewards.isEmpty()) return;
        List<CompoundTag> keep = new ArrayList<>();
        // "Ace has made the advancement [Diamonds!]", a moment after somebody anonymous earned diamonds, says
        // who it was. They still get it, only without the announcement.
        GameRules.BooleanValue announce = player.server.getGameRules().getRule(GameRules.RULE_ANNOUNCE_ADVANCEMENTS);
        boolean announced = announce.get();
        announce.set(false, null);
        try {
            hand(player, rewards, keep);
            player.containerMenu.broadcastChanges(); // which is when advancements look at the inventory
        } finally {
            announce.set(announced, null);
        }
        keep.forEach(reward -> data.ledger.owe(player.getUUID(), reward));
        data.setDirty();
        boolean receipts = false;
        for (CompoundTag reward : rewards) {
            if (!keep.contains(reward)) receipts |= data.ledger.paid(reward.getInt("bounty"), System.currentTimeMillis());
        }
        if (receipts) changed.run();
        if (keep.size() < rewards.size()) {
            player.sendSystemMessage(Component.literal("Something from the bounty board is in your inventory (or at your feet).")
                    .withStyle(ChatFormatting.GOLD));
        }
    }

    private static void hand(ServerPlayer player, List<CompoundTag> rewards, List<CompoundTag> keep) {
        for (CompoundTag reward : rewards) {
            ItemStack kind = ItemStack.parseOptional(player.server.registryAccess(), reward.getCompound("item"));
            if (kind.isEmpty()) { // its mod is missing for now: hold on to it
                keep.add(reward);
                continue;
            }
            for (int left = reward.getInt("count"); left > 0; ) {
                ItemStack stack = kind.copyWithCount(Math.min(left, kind.getMaxStackSize()));
                left -= stack.getCount();
                ItemHandlerHelper.giveItemToPlayer(player, stack);
            }
        }
    }

    // ───────────── telling people ─────────────

    private int show(CommandSourceStack source) {
        BountyLedger<CompoundTag> ledger = BountyData.of(source.getServer()).ledger;
        List<Bounty<CompoundTag>> open = ledger.open;
        List<Bounty<CompoundTag>> claimed = ledger.claimed.stream().limit(5).toList();
        if (open.isEmpty()) {
            line(source, Component.literal("No open bounties.").withStyle(ChatFormatting.GRAY));
        } else {
            line(source, Component.literal("Open bounties").withStyle(ChatFormatting.GOLD));
            for (Bounty<CompoundTag> b : open) {
                ServerPlayer player = source.getPlayer();
                boolean mine = player != null && player.getUUID().equals(b.poster().id());
                MutableComponent text = Component.literal("#" + b.id() + " " + b.job().title() + ", for " + b.label()
                        + (!b.anonymous() ? " (from " + b.poster().name() + ") " : mine ? " (anonymous, yours) " : " (anonymous) ")).withStyle(ChatFormatting.WHITE);
                if (b.job().kind() != Kind.KILL && player != null && b.canBeEarnedBy(player.getUUID())) {
                    text.append(button("I've done it", "/bounty claim " + b.id(), false));
                }
                line(source, text);
            }
        }
        if (!claimed.isEmpty()) {
            line(source, Component.literal("Lately earned").withStyle(ChatFormatting.GOLD));
            for (Bounty<CompoundTag> b : claimed) {
                line(source, Component.literal((b.anonymous() ? "Somebody" : b.claimer().name()) + " got " + b.label() + ": " + b.job().title()).withStyle(ChatFormatting.GRAY));
            }
        }
        line(source, Component.literal("Hold a reward, then: /bounty kill, fetch, loot or task. Start with /bounty anonymous to leave the names out. Or post one from Nova's Launcher.")
                .withStyle(ChatFormatting.GRAY));
        return 1;
    }

    /** The board as one person may see it: an anonymous bounty only tells them if it's their own. */
    static JsonObject snapshot(BountyLedger<CompoundTag> ledger, UUID viewer) {
        JsonObject board = new JsonObject();
        board.add("open", json(ledger.open, viewer));
        board.add("claimed", json(ledger.claimed, viewer));
        return board;
    }

    private static JsonArray json(List<Bounty<CompoundTag>> bounties, UUID viewer) {
        JsonArray all = new JsonArray();
        for (Bounty<CompoundTag> b : bounties) {
            Job job = b.job();
            JsonObject o = new JsonObject();
            o.addProperty("id", b.id());
            o.addProperty("kind", job.kind().name());
            o.addProperty("title", job.title());
            boolean mine = b.poster().id().equals(viewer), won = b.claimer() != null && b.claimer().id().equals(viewer);
            o.addProperty("anonymous", b.anonymous());
            if (!b.anonymous()) person(o, "poster", b.poster());
            if (mine) o.addProperty("mine", true);
            if (job.target() != null) person(o, "target", job.target());
            if (job.item() != null) {
                o.addProperty("wanted", job.count() + " × " + job.what());
                o.addProperty("wantedItem", job.item());
            }
            o.addProperty("reward", b.label());
            o.addProperty("item", b.reward().getCompound("item").getString("id")); // for its picture
            o.addProperty("postedAt", b.postedAt());
            JsonArray hunters = new JsonArray();
            for (Hunter h : b.hunters()) {
                boolean me = h.who().id().equals(viewer);
                if (b.anonymous() && !mine && !me) continue; // the picture could show who they are
                JsonObject hunter = new JsonObject();
                hunter.addProperty("tag", h.tag());
                hunter.addProperty("me", me);
                hunter.addProperty("note", h.note());
                hunter.addProperty("picture", h.picture()); // a new one has a new name
                hunter.addProperty("turnedDown", h.turnedDown());
                hunters.add(hunter);
            }
            o.add("hunters", hunters);
            if (b.claimer() == null && !b.waiting().isEmpty()) {
                o.addProperty("waiting", b.anonymous() ? "Somebody" : String.join(", ", b.waiting().stream().map(Hunter::tag).toList()));
            }
            if (b.claimer() != null) {
                if (!b.anonymous()) person(o, "claimer", b.claimer());
                if (won) o.addProperty("won", true);
                o.addProperty("seen", b.seen());
                // somebody anonymous who is paid the moment they log in has told everyone who they are
                if (b.paidAt() >= 0 && (!b.anonymous() || won)) o.addProperty("paid", b.paidAt() > 0 ? "yes" : "waiting");
                if (b.paidAt() > 0 && (!b.anonymous() || won)) o.addProperty("paidAt", b.paidAt());
                o.addProperty("claimedAt", b.claimedAt());
            }
            all.add(o);
        }
        return all;
    }

    private static void person(JsonObject o, String key, Person person) {
        o.addProperty(key, person.name());
        o.addProperty(key + "Uuid", person.id().toString().replace("-", ""));
    }

    private static Person person(GameProfile profile) {
        return new Person(profile.getId(), profile.getName());
    }

    private void save(BountyData data) {
        data.setDirty();
        changed.run();
    }

    /** News for everyone, so no names from an anonymous bounty. {@code button} may be null. */
    private void tell(MinecraftServer server, String text, Component button) {
        MutableComponent line = Component.literal(text).withStyle(ChatFormatting.GOLD);
        if (button != null) line.append(" ").append(button);
        server.getPlayerList().broadcastSystemMessage(line, false);
        alsoTell.accept(text);
    }

    /** {@code now} runs the command on a click, otherwise it's only typed out for them. */
    private static Component button(String text, String command, boolean now) {
        return Component.literal("[" + text + "]").withStyle(style -> style.withColor(ChatFormatting.GREEN)
                .withClickEvent(new ClickEvent(now ? ClickEvent.Action.RUN_COMMAND : ClickEvent.Action.SUGGEST_COMMAND, command)));
    }

    /** To the player themself, not to whoever used /execute as them. */
    private static void line(CommandSourceStack source, Component text) {
        if (source.getPlayer() != null) source.getPlayer().sendSystemMessage(text);
        else source.sendSuccess(() -> text, false);
    }

    private static int fail(CommandSourceStack source, String why) {
        source.sendFailure(Component.literal(why));
        return 0;
    }
}

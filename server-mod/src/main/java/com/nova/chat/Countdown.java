package com.nova.chat;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.IntegerArgumentType;
import java.util.function.Consumer;
import net.minecraft.ChatFormatting;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;

/**
 * {@code closing 5} warns everyone that the server is about to close, then again as the time runs
 * down. {@code closing 5 stop} also stops the server at the end; {@code closing cancel} calls it off.
 */
final class Countdown {
    /** Seconds left at which players are reminded, longest first. */
    private static final int[] MARKS = {3600, 1800, 900, 600, 300, 180, 60, 30, 10, 5, 4, 3, 2, 1};

    private static final String BACK = " It will be back online within 5 to 10 minutes.";

    private final Consumer<String> alsoTell; // the launcher chat
    private boolean running, stopAfter;
    private long endsAt; // System.nanoTime, so a lagging server doesn't stretch the countdown
    private int left;

    Countdown(Consumer<String> alsoTell) {
        this.alsoTell = alsoTell;
    }

    void register(CommandDispatcher<CommandSourceStack> dispatcher) {
        dispatcher.register(Commands.literal("closing")
                .requires(source -> source.hasPermission(4)) // the console and full operators
                .then(Commands.literal("cancel").executes(context -> cancel(context.getSource())))
                .then(Commands.argument("minutes", IntegerArgumentType.integer(1, 120))
                        .executes(context -> start(context.getSource(), IntegerArgumentType.getInteger(context, "minutes"), false))
                        .then(Commands.literal("stop")
                                .executes(context -> start(context.getSource(), IntegerArgumentType.getInteger(context, "minutes"), true)))));
    }

    private int start(CommandSourceStack source, int minutes, boolean stop) {
        running = true;
        stopAfter = stop;
        left = minutes * 60;
        endsAt = System.nanoTime() + left * 1_000_000_000L;
        warn(source.getServer(), left);
        return 1;
    }

    private int cancel(CommandSourceStack source) {
        if (!running) {
            source.sendFailure(Component.literal("There is no countdown to cancel."));
            return 0;
        }
        running = false;
        say(source.getServer(), "The server is staying open. Countdown cancelled.");
        return 1;
    }

    void reset() {
        running = false;
    }

    void tick(MinecraftServer server) {
        if (!running) return;
        int now = (int) Math.ceil((endsAt - System.nanoTime()) / 1e9);
        if (now >= left) return;
        int mark = due(left, now);
        left = now;
        if (now > 0) {
            if (mark > 0) warn(server, mark);
            return;
        }
        running = false;
        say(server, "The server is closing now." + BACK);
        if (stopAfter) server.halt(false); // what the stop command does
    }

    /** The reminder to give when the time left drops from {@code before} to {@code now}, or 0. */
    static int due(int before, int now) {
        int found = 0;
        // after a lag spike only the latest of the missed reminders is worth saying
        for (int mark : MARKS) {
            if (mark < before && mark >= now) found = mark;
        }
        return found;
    }

    static String words(int seconds) {
        boolean minutes = seconds >= 60 && seconds % 60 == 0;
        int n = minutes ? seconds / 60 : seconds;
        return n + (minutes ? " minute" : " second") + (n == 1 ? "" : "s");
    }

    private void warn(MinecraftServer server, int seconds) {
        // the last few seconds stay short, so the chat isn't a wall of the same sentence
        say(server, "The server is closing in " + words(seconds) + "." + (seconds >= 30 ? BACK : ""));
        // big on screen too, so nobody misses it
        CommandSourceStack quiet = server.createCommandSourceStack().withSuppressedOutput();
        server.getCommands().performPrefixedCommand(quiet, "title @a times 5 50 15");
        server.getCommands().performPrefixedCommand(quiet, "title @a subtitle {\"text\":\"Back online within 5 to 10 minutes\"}");
        server.getCommands().performPrefixedCommand(quiet, "title @a title {\"text\":\"Closing in " + words(seconds) + "\",\"color\":\"gold\"}");
    }

    private void say(MinecraftServer server, String text) {
        server.getPlayerList().broadcastSystemMessage(Component.literal(text).withStyle(ChatFormatting.GOLD), false);
        alsoTell.accept(text);
    }
}

package com.nova.chat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.storage.LevelResource;

/** The pictures people send as proof, as files beside the world's other data. */
final class BountyPictures {
    static final int MOST_BYTES = 200_000;
    private static final int MOST_PIXELS = 2000; // a side: a tiny file can claim to be enormous

    private BountyPictures() {}

    private static Path folder(MinecraftServer server) {
        return server.getWorldPath(LevelResource.ROOT).resolve("data").resolve("novachat_proof");
    }

    static boolean good(byte[] jpeg) {
        if (jpeg.length < 4 || jpeg.length > MOST_BYTES || jpeg[0] != (byte) 0xFF || jpeg[1] != (byte) 0xD8) return false;
        ImageReader reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(jpeg))) {
            reader.setInput(in);
            return reader.getWidth(0) <= MOST_PIXELS && reader.getHeight(0) <= MOST_PIXELS; // reads the header only
        } catch (IOException | RuntimeException e) {
            return false;
        } finally {
            reader.dispose();
        }
    }

    /** Keeps a picture and answers what to ask for it by. */
    static String keep(MinecraftServer server, byte[] jpeg) throws IOException {
        String name = UUID.randomUUID() + ".jpg";
        Files.createDirectories(folder(server));
        Files.write(folder(server).resolve(name), jpeg);
        return name;
    }

    /** {@code name} is one of ours, from the world's save. Null if it's gone. */
    static byte[] read(MinecraftServer server, String name) {
        try {
            return Files.readAllBytes(folder(server).resolve(name));
        } catch (IOException e) {
            return null;
        }
    }

    /** Throws out the pictures of bounties that are no longer on the board. */
    static void sweep(MinecraftServer server, Set<String> used) {
        if (!Files.isDirectory(folder(server))) return;
        try (Stream<Path> files = Files.list(folder(server))) {
            List<Path> unused = files.filter(file -> !used.contains(file.getFileName().toString())).toList();
            for (Path file : unused) Files.delete(file);
        } catch (IOException e) {
            NovaChatMod.LOG.warn("Couldn't tidy up bounty pictures", e);
        }
    }
}

package com.nova.chat;

import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.material.MapColor;

/** Draws the ground round a death, the way a map item would. */
final class Terrain {
    private Terrain() {}

    /** Only looks at chunks that are already loaded. Black is unknown. */
    static void draw(ServerLevel level, BlockPos centre, Run run) {
        int size = Run.MAP;
        run.mapX = centre.getX() - size / 2;
        run.mapZ = centre.getZ() - size / 2;
        byte[] out = new byte[size * size * 2];
        BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
        for (int x = 0; x < size; x++) {
            int north = Integer.MIN_VALUE; // the height of the block before this one
            for (int z = 0; z < size; z++) {
                int wx = run.mapX + x, wz = run.mapZ + z;
                LevelChunk chunk = level.getChunkSource().getChunkNow(wx >> 4, wz >> 4);
                if (chunk == null) {
                    north = Integer.MIN_VALUE;
                    continue;
                }
                int y = chunk.getHeight(Heightmap.Types.WORLD_SURFACE, wx & 15, wz & 15);
                if (level.dimensionType().hasCeiling()) {
                    // under the roof: start where they died, and go up out of the rock if need be
                    y = Math.min(y, centre.getY() + 1);
                    for (int up = 0; up < 24 && !chunk.getBlockState(at.set(wx, y, wz)).isAir(); up++) y++;
                }
                MapColor colour = MapColor.NONE;
                for (; y >= level.getMinBuildHeight(); y--) {
                    colour = chunk.getBlockState(at.set(wx, y, wz)).getMapColor(level, at);
                    if (colour != MapColor.NONE) break; // air and glass have none
                }
                if (colour != MapColor.NONE) {
                    MapColor.Brightness light = north == Integer.MIN_VALUE || y == north ? MapColor.Brightness.NORMAL
                            : y > north ? MapColor.Brightness.HIGH : MapColor.Brightness.LOW;
                    int bgr = colour.calculateRGBColor(light);
                    int rgb565 = (bgr & 0xF8) << 8 | (bgr >> 8 & 0xFC) << 3 | (bgr >> 16 & 0xF8) >> 3;
                    int i = (z * size + x) * 2;
                    out[i] = (byte) (rgb565 >> 8);
                    out[i + 1] = (byte) rgb565;
                }
                north = y;
            }
        }
        run.map = out;
    }
}

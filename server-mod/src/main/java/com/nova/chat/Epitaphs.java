package com.nova.chat;

import java.util.Random;

/** What the stone says until its owner writes something better. */
final class Epitaphs {
    private Epitaphs() {}

    static String pick(String death, Random random) {
        String[] lines = switch (death) {
            case "fall", "flyIntoWall", "stalagmite" -> new String[] {
                "The ground was closer than it looked.", "Forgot the water bucket.", "Flew, briefly."};
            case "lava", "inFire", "onFire", "hotFloor", "campfire" -> new String[] {
                "It looked warm.", "Dug straight down.", "Well done. Literally."};
            case "drown" -> new String[] {"Thought there'd be an air pocket.", "Not a fish, as it turns out."};
            case "player", "arrow", "trident" -> new String[] {
                "It was personal.", "Trusted the wrong neighbour.", "Should have checked behind."};
            case "mob", "mobProjectile", "sting" -> new String[] {
                "Wanted to pet it.", "There was one more behind the first.", "Brought a torch to a sword fight."};
            case "explosion", "explosion.player", "fireworks", "badRespawnPoint" -> new String[] {
                "Heard a hiss. Turned round.", "Now in several biomes at once."};
            case "outOfWorld", "outsideBorder" -> new String[] {"Still falling.", "Wondered what was down there."};
            case "starve" -> new String[] {"One year of cheese, and forgot to eat it."};
            case "inWall", "cramming", "fallingBlock", "anvil" -> new String[] {"Became one with the block."};
            case "freeze" -> new String[] {"Chill to the very end."};
            case "cactus", "sweetBerryBush", "thorns" -> new String[] {"Hugged the wrong plant."};
            case "magic", "indirectMagic", "wither", "witherSkull", "dragonBreath", "sonic_boom" -> new String[] {
                "Didn't read the label.", "It was a bad potion."};
            case "lightningBolt" -> new String[] {"Stood under the only tree."};
            default -> new String[] {"Had a plan. This wasn't it.", "Will be back in five minutes.", "It worked last time."};
        };
        return lines[random.nextInt(lines.length)];
    }
}

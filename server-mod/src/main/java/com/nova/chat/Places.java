package com.nova.chat;

/** Puts a biome and a dimension into words that are no help in finding anything. */
final class Places {
    private Places() {}

    /** "somewhere in a Dark Forest", or "the Nether, somewhere in a Crimson Forest". */
    static String describe(String dimension, boolean overworld, String biome) {
        String in = biome.startsWith("The ") ? "the " + biome.substring(4)
                : biome.endsWith("s") ? "the " + biome // the Badlands, the Plains
                : ("AEIOU".indexOf(Character.toUpperCase(biome.charAt(0))) >= 0 ? "an " : "a ") + biome;
        if (overworld) return "somewhere in " + in;
        // the End is in the End, and that's enough said
        if (in.substring(in.indexOf(' ') + 1).equals(dimension.substring(4))) return "somewhere in " + dimension;
        return dimension + ", somewhere in " + in;
    }

    /** "the_nether" to "the Nether". */
    static String dimension(String path) {
        return "the " + title(path.replaceFirst("^the_", ""));
    }

    /** "dark_forest" to "Dark Forest". */
    static String title(String path) {
        StringBuilder out = new StringBuilder();
        for (String word : path.substring(path.lastIndexOf('/') + 1).split("_")) {
            if (word.isEmpty()) continue;
            if (!out.isEmpty()) out.append(' ');
            out.append(Character.toUpperCase(word.charAt(0))).append(word.substring(1));
        }
        return out.isEmpty() ? "Unknown" : out.toString();
    }
}

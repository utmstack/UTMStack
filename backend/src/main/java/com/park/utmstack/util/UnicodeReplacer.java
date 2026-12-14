package com.park.utmstack.util;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class UnicodeReplacer {
    private static final Pattern UNICODE_PATTERN = Pattern.compile("\\\\u([0-9A-Fa-f]{4})");

    /**
     * Method to replace Unicode sequences with their corresponding characters.
     *
     * @param input The text containing Unicode sequences.
     * @return The text with Unicode sequences replaced by their actual characters.
     */
    public static String replaceUnicode(String input) {
        if (input == null) {
            return null;
        }
        Matcher matcher = UNICODE_PATTERN.matcher(input);
        StringBuilder result = new StringBuilder();

        while (matcher.find()) {
            // Converts non-ASCII Unicode sequences back to characters while preserving
            // ASCII escapes (U+0022, U+000A, U+005C, etc.) so escaped Painless literals
            // cannot break syntax, and quotes replacement chars so '$' or '\' never throw.
            int codePoint = Integer.parseInt(matcher.group(1), 16);
            if (codePoint < 0x80) {
                matcher.appendReplacement(result, Matcher.quoteReplacement(matcher.group(0)));
            } else {
                matcher.appendReplacement(result, Matcher.quoteReplacement(String.valueOf((char) codePoint)));
            }
        }

        matcher.appendTail(result);
        return result.toString();
    }
}
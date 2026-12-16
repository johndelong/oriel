package com.johndelong.oriel.display;

import java.time.LocalTime;
import java.time.ZonedDateTime;

/**
 * The nightly screen-off window in local wall-clock time. A window whose sleep
 * time is after its wake time crosses midnight. Pure, so it can be tested off
 * the device.
 */
public final class SleepWindow {

    public final LocalTime sleepAt;
    public final LocalTime wakeAt;

    public SleepWindow(LocalTime sleepAt, LocalTime wakeAt) {
        this.sleepAt = sleepAt;
        this.wakeAt = wakeAt;
    }

    /** Parses `HH:MM`; throws on anything else. */
    public static LocalTime parse(String clock) {
        if (clock == null || !clock.matches("([01][0-9]|2[0-3]):[0-5][0-9]")) {
            throw new IllegalArgumentException("Expected HH:MM, got " + clock);
        }
        return LocalTime.parse(clock);
    }

    /** Equal times make an empty window rather than a whole day asleep. */
    public boolean contains(LocalTime now) {
        if (sleepAt.equals(wakeAt)) return false;
        if (sleepAt.isBefore(wakeAt)) return !now.isBefore(sleepAt) && now.isBefore(wakeAt);
        return !now.isBefore(sleepAt) || now.isBefore(wakeAt);
    }

    /**
     * The next moment after `now` that the wall clock reads `time`. Built from
     * the local date rather than by adding 24 hours, so a DST change between
     * now and then cannot shift it; a time skipped by spring-forward resolves to
     * just after the gap.
     */
    public static ZonedDateTime next(ZonedDateTime now, LocalTime time) {
        ZonedDateTime today = ZonedDateTime.of(now.toLocalDate(), time, now.getZone());
        if (today.isAfter(now)) return today;
        return ZonedDateTime.of(now.toLocalDate().plusDays(1), time, now.getZone());
    }
}

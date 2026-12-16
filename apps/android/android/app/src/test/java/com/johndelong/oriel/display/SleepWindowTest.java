package com.johndelong.oriel.display;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import org.junit.Test;

public class SleepWindowTest {

    private static final ZoneId EASTERN = ZoneId.of("America/New_York");

    private static SleepWindow window(String sleep, String wake) {
        return new SleepWindow(SleepWindow.parse(sleep), SleepWindow.parse(wake));
    }

    @Test
    public void overnightWindowSpansMidnight() {
        SleepWindow w = window("22:00", "06:30");
        assertTrue(w.contains(LocalTime.of(22, 0)));
        assertTrue(w.contains(LocalTime.of(0, 0)));
        assertTrue(w.contains(LocalTime.of(6, 29)));
        assertFalse(w.contains(LocalTime.of(6, 30)));
        assertFalse(w.contains(LocalTime.of(21, 59)));
        assertFalse(w.contains(LocalTime.NOON));
    }

    @Test
    public void sameDayWindow() {
        SleepWindow w = window("09:00", "15:00");
        assertTrue(w.contains(LocalTime.of(12, 0)));
        assertFalse(w.contains(LocalTime.of(15, 0)));
        assertFalse(w.contains(LocalTime.of(23, 0)));
    }

    @Test
    public void equalTimesNeverSleep() {
        assertFalse(window("22:00", "22:00").contains(LocalTime.of(22, 0)));
    }

    @Test
    public void nextIsTodayOrTomorrow() {
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 15, 21, 0, 0, 0, EASTERN);
        assertEquals(ZonedDateTime.of(2026, 12, 15, 22, 0, 0, 0, EASTERN), SleepWindow.next(now, LocalTime.of(22, 0)));
        assertEquals(ZonedDateTime.of(2026, 12, 16, 21, 0, 0, 0, EASTERN), SleepWindow.next(now, LocalTime.of(21, 0)));
    }

    @Test
    public void nextKeepsWallClockAcrossDst() {
        // The night before clocks fall back is 25 hours long; the wake time must
        // still land at 06:30 local, not an hour early.
        ZonedDateTime evening = ZonedDateTime.of(2026, 10, 31, 22, 0, 0, 0, EASTERN);
        ZonedDateTime wake = SleepWindow.next(evening, LocalTime.of(6, 30));
        assertEquals(LocalTime.of(6, 30), wake.toLocalTime());
        assertEquals(1, wake.getDayOfMonth());
    }

    @Test
    public void timeSkippedBySpringForwardLandsAfterTheGap() {
        ZonedDateTime evening = ZonedDateTime.of(2026, 3, 7, 23, 0, 0, 0, EASTERN);
        ZonedDateTime at = SleepWindow.next(evening, LocalTime.of(2, 30));
        assertEquals(LocalTime.of(3, 30), at.toLocalTime());
    }

    @Test
    public void rejectsMalformedTimes() {
        assertThrows(IllegalArgumentException.class, () -> SleepWindow.parse("7:30"));
        assertThrows(IllegalArgumentException.class, () -> SleepWindow.parse("24:00"));
        assertThrows(IllegalArgumentException.class, () -> SleepWindow.parse(null));
    }
}

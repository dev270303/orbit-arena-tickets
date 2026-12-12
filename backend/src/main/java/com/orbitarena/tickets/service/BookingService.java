package com.orbitarena.tickets.service;

import com.orbitarena.tickets.layout.StadiumLayout;
import com.orbitarena.tickets.web.ApiException;
import com.orbitarena.tickets.web.Dtos.BookedSeat;
import com.orbitarena.tickets.web.Dtos.BookingResponse;
import com.orbitarena.tickets.web.Dtos.HoldResponse;
import com.orbitarena.tickets.web.Dtos.SeatRef;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.regex.Pattern;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Seat holds and bookings.
 *
 * How double-booking is prevented:
 *  1. A buyer first "holds" seats. Each seat row is locked with SELECT ... FOR UPDATE,
 *     so two buyers racing for the same seat are processed one after the other.
 *  2. A hold lasts a few minutes. Expired holds count as available again.
 *  3. Booking turns the held seats into SOLD inside one transaction.
 */
@Service
public class BookingService {
    public static final long EVENT_ID = 1L;
    private static final long STATUS_CACHE_MS = 20_000;
    private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final Pattern TOKEN = Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");

    private final JdbcTemplate jdbc;
    private final int holdMinutes;
    private final int maxActiveHolds;
    private final SecretKeySpec ownerKey;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, StadiumLayout.Section> sectionsByCode = new LinkedHashMap<>();
    private final Map<String, int[]> rowOffsets = new HashMap<>();

    /** Cached seat statuses, so frequent polling doesn't hit the database every time. */
    private volatile Snapshot snapshot;
    private volatile Map<String, Object> eventCache;

    private record Snapshot(Map<String, char[]> status, Map<String, long[]> holdExpiry, long loadedAt) {}

    private record LockedSeat(long id, String status, long holdExpiresAt, int price) {}

    private record HeldSeat(String section, int row, int seat, int price, String status, long holdExpiresAt) {}

    public BookingService(JdbcTemplate jdbc,
                          @Value("${app.hold-minutes:8}") int holdMinutes,
                          @Value("${app.max-active-holds:2}") int maxActiveHolds,
                          @Value("${app.secret:}") String secret) {
        this.jdbc = jdbc;
        this.holdMinutes = holdMinutes;
        this.maxActiveHolds = maxActiveHolds;
        byte[] key = new byte[32];
        if (secret == null || secret.isBlank()) random.nextBytes(key); // a fresh random key each start
        else key = secret.getBytes(StandardCharsets.UTF_8);
        this.ownerKey = new SecretKeySpec(key, "HmacSHA256");
        for (StadiumLayout.Section s : StadiumLayout.sections()) {
            sectionsByCode.put(s.code(), s);
            int[] offsets = new int[s.rowSeats().length];
            int acc = 0;
            for (int r = 0; r < offsets.length; r++) {
                offsets[r] = acc;
                acc += s.rowSeats()[r];
            }
            rowOffsets.put(s.code(), offsets);
        }
    }

    public int holdMinutes() {
        return holdMinutes;
    }

    public void requireEvent(long eventId) {
        if (eventId != EVENT_ID) throw new ApiException(HttpStatus.NOT_FOUND, "Event not found");
    }

    public Map<String, Object> eventInfo() {
        Map<String, Object> cached = eventCache;
        if (cached != null) return cached;
        List<Map<String, Object>> rows = jdbc.query(
                "SELECT id, home_team, away_team, competition, venue, kickoff FROM events WHERE id = ?",
                (rs, i) -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getLong("id"));
                    m.put("homeTeam", rs.getString("home_team"));
                    m.put("awayTeam", rs.getString("away_team"));
                    m.put("name", rs.getString("home_team") + " vs " + rs.getString("away_team"));
                    m.put("competition", rs.getString("competition"));
                    m.put("venue", rs.getString("venue"));
                    m.put("kickoff", rs.getString("kickoff"));
                    return m;
                }, EVENT_ID);
        if (rows.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Event not found");
        eventCache = rows.get(0);
        return eventCache;
    }

    /* ------------------------------------------------------------ */
    /* Seat status: one character per seat, in row/seat order        */
    /* A = available, H = held, S = sold                             */
    /* ------------------------------------------------------------ */
    public Map<String, String> sectionStatus() {
        long now = System.currentTimeMillis();
        Snapshot s = snapshot;
        if (s == null || now - s.loadedAt() > STATUS_CACHE_MS) {
            s = loadSnapshot();
            snapshot = s;
        }
        Map<String, String> out = new LinkedHashMap<>();
        for (Map.Entry<String, char[]> e : s.status().entrySet()) {
            char[] chars = e.getValue().clone();
            long[] expiry = s.holdExpiry().get(e.getKey());
            for (int i = 0; i < chars.length; i++) {
                if (chars[i] == 'H' && expiry[i] < now) chars[i] = 'A';
            }
            out.put(e.getKey(), new String(chars));
        }
        return out;
    }

    private Snapshot loadSnapshot() {
        Map<String, char[]> status = new LinkedHashMap<>();
        Map<String, long[]> expiry = new HashMap<>();
        for (StadiumLayout.Section sec : sectionsByCode.values()) {
            char[] c = new char[sec.total()];
            java.util.Arrays.fill(c, 'S'); // seats missing from the DB are never sellable
            status.put(sec.code(), c);
            expiry.put(sec.code(), new long[sec.total()]);
        }
        jdbc.query("SELECT section_code, row_no, seat_no, status, hold_expires_at FROM seats WHERE event_id = ?",
                (RowCallbackHandler) rs -> {
                    String code = rs.getString(1);
                    int idx = seatIndex(code, rs.getInt(2), rs.getInt(3));
                    if (idx < 0) return;
                    char ch = switch (rs.getString(4)) {
                        case "AVAILABLE" -> 'A';
                        case "HELD" -> 'H';
                        default -> 'S';
                    };
                    status.get(code)[idx] = ch;
                    expiry.get(code)[idx] = rs.getLong(5);
                }, EVENT_ID);
        return new Snapshot(status, expiry, System.currentTimeMillis());
    }

    private int seatIndex(String code, int row, int seat) {
        StadiumLayout.Section sec = sectionsByCode.get(code);
        if (sec == null || row < 1 || row > sec.rowSeats().length || seat < 1 || seat > sec.rowSeats()[row - 1]) return -1;
        return rowOffsets.get(code)[row - 1] + seat - 1;
    }

    /* ------------------------------------------------------------ */
    /* Holds                                                         */
    /* ------------------------------------------------------------ */
    @Transactional
    public HoldResponse hold(List<SeatRef> refs, String clientIp) {
        Set<String> seen = new HashSet<>();
        for (SeatRef r : refs) {
            if (seatIndex(r.section(), r.row(), r.seat()) < 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST,
                        "Seat " + r.section() + "/" + r.row() + "/" + r.seat() + " does not exist");
            }
            if (!seen.add(r.section() + "|" + r.row() + "|" + r.seat())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "The same seat was sent twice");
            }
        }

        long now = System.currentTimeMillis();
        // Free up holds that have run out, so their seats can be held again.
        jdbc.update("UPDATE seats SET status = 'AVAILABLE', hold_token = NULL, hold_expires_at = NULL, hold_owner = NULL "
                + "WHERE event_id = ? AND status = 'HELD' AND hold_expires_at < ?", EVENT_ID, now);

        // One visitor can't lock up lots of seats: cap the number of active holds per client.
        String owner = ownerFingerprint(clientIp);
        Integer active = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT hold_token) FROM seats WHERE event_id = ? AND status = 'HELD' AND hold_owner = ? AND hold_expires_at >= ?",
                Integer.class, EVENT_ID, owner, now);
        if (active != null && active >= maxActiveHolds) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,
                    "You already have seats on hold. Finish or cancel that checkout first.");
        }

        // Lock rows in a fixed order so two buyers can never deadlock each other.
        List<SeatRef> sorted = new ArrayList<>(refs);
        sorted.sort(Comparator.comparing(SeatRef::section).thenComparingInt(SeatRef::row).thenComparingInt(SeatRef::seat));

        List<LockedSeat> locked = new ArrayList<>();
        List<SeatRef> unavailable = new ArrayList<>();
        for (SeatRef r : sorted) {
            List<LockedSeat> rows = jdbc.query(
                    "SELECT id, status, hold_expires_at, price FROM seats "
                            + "WHERE event_id = ? AND section_code = ? AND row_no = ? AND seat_no = ? FOR UPDATE",
                    (rs, i) -> new LockedSeat(rs.getLong(1), rs.getString(2), rs.getLong(3), rs.getInt(4)),
                    EVENT_ID, r.section(), r.row(), r.seat());
            if (rows.isEmpty()) {
                unavailable.add(r);
                continue;
            }
            LockedSeat seat = rows.get(0);
            boolean free = "AVAILABLE".equals(seat.status())
                    || ("HELD".equals(seat.status()) && seat.holdExpiresAt() < now);
            if (free) locked.add(seat); else unavailable.add(r);
        }
        if (!unavailable.isEmpty()) {
            invalidateStatusAfterCommit();
            throw new ApiException(HttpStatus.CONFLICT, "Some seats were just taken by someone else.",
                    Map.of("unavailable", unavailable));
        }

        String token = UUID.randomUUID().toString();
        long expiresAt = now + holdMinutes * 60_000L;
        int total = 0;
        for (LockedSeat s : locked) {
            jdbc.update("UPDATE seats SET status = 'HELD', hold_token = ?, hold_expires_at = ?, hold_owner = ? WHERE id = ?",
                    token, expiresAt, owner, s.id());
            total += s.price();
        }
        invalidateStatusAfterCommit();
        return new HoldResponse(token, expiresAt, total);
    }

    @Transactional
    public int release(String token) {
        if (token == null || !TOKEN.matcher(token).matches()) return 0;
        int n = jdbc.update("UPDATE seats SET status = 'AVAILABLE', hold_token = NULL, hold_expires_at = NULL, hold_owner = NULL "
                + "WHERE event_id = ? AND hold_token = ? AND status = 'HELD'", EVENT_ID, token);
        invalidateStatusAfterCommit();
        return n;
    }

    /* ------------------------------------------------------------ */
    /* Bookings                                                      */
    /* ------------------------------------------------------------ */
    @Transactional
    public BookingResponse book(String token, String name, String email) {
        if (!TOKEN.matcher(token).matches()) throw new ApiException(HttpStatus.GONE, "Your hold expired. Please pick your seats again.");
        long now = System.currentTimeMillis();
        List<HeldSeat> seats = jdbc.query(
                "SELECT section_code, row_no, seat_no, price, status, hold_expires_at FROM seats "
                        + "WHERE event_id = ? AND hold_token = ? ORDER BY section_code, row_no, seat_no FOR UPDATE",
                (rs, i) -> new HeldSeat(rs.getString(1), rs.getInt(2), rs.getInt(3), rs.getInt(4), rs.getString(5), rs.getLong(6)),
                EVENT_ID, token);
        boolean expired = seats.isEmpty()
                || seats.stream().anyMatch(s -> !"HELD".equals(s.status()) || s.holdExpiresAt() < now);
        if (expired) throw new ApiException(HttpStatus.GONE, "Your hold expired. Please pick your seats again.");

        // In a real app, verify the payment here (for example a Razorpay payment signature)
        // before marking seats as sold. This project runs in test mode, so payment always succeeds.

        String code = newBookingCode();
        int total = seats.stream().mapToInt(HeldSeat::price).sum();
        jdbc.update("INSERT INTO bookings (code, event_id, customer_name, email, seat_count, total_amount, created_at) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?)", code, EVENT_ID, name, email, seats.size(), total, now);
        jdbc.update("UPDATE seats SET status = 'SOLD', booking_code = ?, hold_token = NULL, hold_expires_at = NULL, hold_owner = NULL "
                + "WHERE event_id = ? AND hold_token = ?", code, EVENT_ID, token);
        invalidateStatusAfterCommit();

        List<BookedSeat> booked = seats.stream()
                .map(s -> new BookedSeat(s.section(), s.row(), s.seat(), s.price()))
                .toList();
        return new BookingResponse(code, name, email, total, now, booked);
    }

    /** Find a booking. Needs both the booking code and the email it was made with. */
    public BookingResponse lookup(String code, String email) {
        List<BookingResponse> found = jdbc.query(
                "SELECT code, customer_name, email, total_amount, created_at FROM bookings WHERE code = ? AND LOWER(email) = LOWER(?)",
                (rs, i) -> new BookingResponse(rs.getString(1), rs.getString(2), maskEmail(rs.getString(3)), rs.getInt(4), rs.getLong(5), List.of()),
                code, email);
        // Same message whether the code or the email is wrong, so nobody can probe for valid codes.
        if (found.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "No booking matches that code and email.");
        List<BookedSeat> seats = jdbc.query(
                "SELECT section_code, row_no, seat_no, price FROM seats WHERE booking_code = ? ORDER BY section_code, row_no, seat_no",
                (rs, i) -> new BookedSeat(rs.getString(1), rs.getInt(2), rs.getInt(3), rs.getInt(4)),
                code);
        BookingResponse b = found.get(0);
        return new BookingResponse(b.code(), b.name(), b.email(), b.total(), b.createdAt(), seats);
    }

    private static String maskEmail(String email) {
        int at = email.indexOf('@');
        if (at <= 1) return "***" + (at >= 0 ? email.substring(at) : "");
        return email.charAt(0) + "***" + email.substring(at);
    }

    /** A keyed hash of the client's IP: lets us count holds per visitor without storing their IP. */
    private String ownerFingerprint(String clientIp) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(ownerKey);
            byte[] h = mac.doFinal(String.valueOf(clientIp).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(h, 0, 16);
        } catch (Exception e) {
            throw new IllegalStateException("HMAC unavailable", e);
        }
    }

    private String newBookingCode() {
        StringBuilder sb = new StringBuilder("OA-");
        for (int i = 0; i < 8; i++) sb.append(CODE_CHARS.charAt(random.nextInt(CODE_CHARS.length())));
        return sb.toString();
    }

    /** Drop the cached statuses once the current transaction has committed. */
    private void invalidateStatusAfterCommit() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    snapshot = null;
                }
            });
        } else {
            snapshot = null;
        }
    }
}

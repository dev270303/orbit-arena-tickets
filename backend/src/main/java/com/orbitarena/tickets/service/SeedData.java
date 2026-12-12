package com.orbitarena.tickets.service;

import com.orbitarena.tickets.layout.StadiumLayout;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Creates the demo match and all its seats the first time the app starts
 * against an empty database. About a third of the seats start out as already sold.
 */
@Component
public class SeedData implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(SeedData.class);
    private static final String INSERT_SEAT =
            "INSERT INTO seats (event_id, section_code, tier, row_no, seat_no, price, status) VALUES (?, ?, ?, ?, ?, ?, ?)";

    private final JdbcTemplate jdbc;

    public SeedData(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        Integer existing = jdbc.queryForObject("SELECT COUNT(*) FROM events WHERE id = ?", Integer.class, BookingService.EVENT_ID);
        if (existing != null && existing > 0) {
            log.info("Seed data already present, skipping");
            return;
        }

        jdbc.update("INSERT INTO events (id, home_team, away_team, competition, venue, kickoff) VALUES (?, ?, ?, ?, ?, ?)",
                BookingService.EVENT_ID, "Noida Comets", "Ganga Rovers", "Super League", "Orbit Arena",
                "2027-03-13T19:45:00+05:30");

        Random rnd = new Random(2027);
        List<Object[]> batch = new ArrayList<>(1000);
        int count = 0;
        for (StadiumLayout.Section s : StadiumLayout.sections()) {
            int[] rowSeats = s.rowSeats();
            for (int r = 0; r < rowSeats.length; r++) {
                double heat = 0.15 + rnd.nextDouble() * 0.45 + (s.price() >= 2400 ? 0.15 : 0);
                for (int j = 0; j < rowSeats[r]; j++) {
                    String status = rnd.nextDouble() < heat ? "SOLD" : "AVAILABLE";
                    batch.add(new Object[]{BookingService.EVENT_ID, s.code(), s.tier(), r + 1, j + 1, s.price(), status});
                    count++;
                    if (batch.size() == 1000) {
                        jdbc.batchUpdate(INSERT_SEAT, batch);
                        batch.clear();
                    }
                }
            }
        }
        if (!batch.isEmpty()) jdbc.batchUpdate(INSERT_SEAT, batch);
        log.info("Seeded event {} with {} seats", BookingService.EVENT_ID, count);
    }
}

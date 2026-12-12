package com.orbitarena.tickets.layout;

import java.util.ArrayList;
import java.util.List;

/**
 * Stadium layout. Must match frontend/js/layout.js exactly, because the front end
 * builds the 3D seats from these numbers and addresses seats as (section, row, seat).
 */
public final class StadiumLayout {

    public record Tier(int tier, int sections, int rows, int baseSeats) {}

    public record Section(String code, int tier, int index, int price, int[] rowSeats) {
        public int total() {
            int t = 0;
            for (int n : rowSeats) t += n;
            return t;
        }
    }

    public static final List<Tier> TIERS = List.of(
            new Tier(1, 24, 16, 20),
            new Tier(2, 24, 12, 24));

    private StadiumLayout() {}

    public static int seatsInRow(Tier t, int rowIdx) {
        return t.baseSeats() + rowIdx / 2;
    }

    public static String sectionCode(int tier, int idx) {
        return tier + String.format("%02d", idx + 1);
    }

    /** Sideline sections cost more than the ones behind the goals. */
    public static int price(int tier, int idx, int count) {
        double angle = ((idx + 0.5) / count) * Math.PI * 2;
        boolean sideline = Math.abs(Math.sin(angle)) > 0.7;
        if (tier == 1) return sideline ? 2400 : 1500;
        return sideline ? 1200 : 800;
    }

    public static List<Section> sections() {
        List<Section> list = new ArrayList<>();
        for (Tier t : TIERS) {
            for (int i = 0; i < t.sections(); i++) {
                int[] rowSeats = new int[t.rows()];
                for (int r = 0; r < t.rows(); r++) rowSeats[r] = seatsInRow(t, r);
                list.add(new Section(sectionCode(t.tier(), i), t.tier(), i, price(t.tier(), i, t.sections()), rowSeats));
            }
        }
        return list;
    }
}

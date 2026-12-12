// Shared stadium layout.
// The backend (StadiumLayout.java) uses exactly the same numbers, so
// "section 112, row 7, seat 12" means the same physical seat on both sides.

export const DEFAULT_EVENT = {
  id: 1,
  name: 'Noida Comets vs Ganga Rovers',
  homeTeam: 'Noida Comets',
  awayTeam: 'Ganga Rovers',
  competition: 'Super League',
  venue: 'Orbit Arena',
  kickoff: '2027-03-13T19:45:00+05:30',
};

export const DEFAULT_TIERS = [
  { tier: 1, sections: 24, rows: 16, baseSeats: 20 },
  { tier: 2, sections: 24, rows: 12, baseSeats: 24 },
];

export const seatsInRow = (tier, rowIdx) => tier.baseSeats + Math.floor(rowIdx / 2);

export const sectionCode = (tierNo, idx) => `${tierNo}${String(idx + 1).padStart(2, '0')}`;

// Sideline sections cost more than the ones behind the goals.
export function sectionPrice(tierNo, idx, count) {
  const angle = ((idx + 0.5) / count) * Math.PI * 2;
  const sideline = Math.abs(Math.sin(angle)) > 0.7;
  if (tierNo === 1) return sideline ? 2400 : 1500;
  return sideline ? 1200 : 800;
}

export function buildSections(tiers, priceOverrides = {}) {
  const list = [];
  for (const t of tiers) {
    for (let i = 0; i < t.sections; i++) {
      const code = sectionCode(t.tier, i);
      const rowSeats = [];
      let total = 0;
      for (let r = 0; r < t.rows; r++) {
        const n = seatsInRow(t, r);
        rowSeats.push(n);
        total += n;
      }
      list.push({
        code,
        tier: t.tier,
        tierDef: t,
        index: i,
        rowSeats,
        total,
        price: priceOverrides[code] ?? sectionPrice(t.tier, i, t.sections),
      });
    }
  }
  return list;
}

// Converts a flat seat index inside a section to { row, seat } (both 1-based).
export function rowSeatOf(section, index) {
  let i = index;
  for (let r = 0; r < section.rowSeats.length; r++) {
    if (i < section.rowSeats[r]) return { row: r + 1, seat: i + 1 };
    i -= section.rowSeats[r];
  }
  throw new Error(`Seat index ${index} out of range for section ${section.code}`);
}

export function indexOf(section, row, seat) {
  let idx = 0;
  for (let r = 0; r < row - 1; r++) idx += section.rowSeats[r];
  return idx + seat - 1;
}

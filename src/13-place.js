/* Does the recorded place fit the recorded time? Works offline: it uses the sun's position and the time zone, not a map.
   A match is only a clue, because a careful person can type in a believable place and time. */
{
  const R = Math.PI / 180, get = (l, id) => { const f = l && l.find(x => x.id === id); return f ? f.v : undefined; };
  /* Where the sun was. Good to a fraction of a degree. Direction is degrees clockwise from north. */
  XR.sun = (ms, lat, lon) => {
    const n = ms / 864e5 - 10957.5, g = (357.529 + .98560028 * n) * R, L = (280.459 + .98564736 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, e = (23.439 - 3.6e-7 * n) * R, ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L)), H = ((18.697374558 + 24.06570982441908 * n) * 15 + lon) * R - ra, p = lat * R;
    return { height: Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H)) / R, direction: (Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(H)) / R + 360) % 360 };
  };
  const WAY = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], way = d => WAY[Math.round(d / 45) % 8], hm = h => `UTC${h < 0 ? '−' : '+'}${Math.floor(Math.abs(h))}${Math.abs(h) % 1 ? ':' + String(Math.round(Math.abs(h) % 1 * 60)).padStart(2, 0) : ''}`;
  XR.placeCheck = T => {
    if (!T || !T.gps) return null; const g = T.gps, P = T.photo || [], dms = (v, side, neg) => Array.isArray(v) && v.length === 3 && v.every(isFinite) ? (v[0] + v[1] / 60 + v[2] / 3600) * (String(side || '').toUpperCase().startsWith(neg) ? -1 : 1) : NaN, lat = dms(get(g, 2), get(g, 1), 'S'), lon = dms(get(g, 4), get(g, 3), 'W');
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || !lat && !lon) return null;
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(get(P, 0x9003) || ''), taken = m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null, z = /^([+-])(\d\d):(\d\d)/.exec(get(P, 0x9011) || get(P, 0x9010) || ''), gd = /^(\d{4}):(\d\d):(\d\d)/.exec(get(g, 29) || ''), gt = get(g, 7), sat = gd && Array.isArray(gt) && gt.length === 3 && gt.every(isFinite) ? Date.UTC(gd[1], gd[2] - 1, gd[3]) + (gt[0] * 3600 + gt[1] * 60 + gt[2]) * 1e3 : null;
    let zone = z ? (z[1] === '-' ? -1 : 1) * (+z[2] + z[3] / 60) : null, guessed = false; if (zone === null && taken !== null && sat !== null) { const d = Math.round((taken - sat) / 9e5) / 4; if (Math.abs(d) <= 14) { zone = d; guessed = true; } }
    const utc = taken !== null && z ? taken - zone * 36e5 : sat, out = { lat, lon, zone, rows: [], agree: [], clash: [], odd: [] };
    if (zone !== null) { const natural = lon / 15, gap = ((zone - natural + 36) % 24 + 24) % 24 - 12, tech = `clock ${hm(zone)}${guessed ? ' (worked out from GPS time)' : ''}; the sun at that longitude keeps ${hm(Math.round(natural * 4) / 4)}`; out.rows.push(['Camera clock’s time zone', hm(zone)], ['Time zone expected there', `about ${hm(Math.round(natural))}, give or take 3 hours`]); Math.abs(gap) > 4 ? out.clash.push({ text: 'The camera clock’s time zone doesn’t fit the place on the map', tech }) : out.agree.push({ text: 'The camera clock’s time zone fits the place on the map', tech }); }
    if (utc !== null) {
      const s = XR.sun(utc, lat, lon), up = s.height > .5; out.sun = s; out.rows.push(['The sun then and there', up ? `${Math.round(s.height)}° above the horizon, in the ${way(s.direction)}` : s.height > -.9 ? 'on the horizon' : s.height > -6 ? 'just below the horizon (twilight)' : 'down (night)']);
      if (up) out.rows.push(['Shadows should point', `${way(s.direction + 180)} (${Math.round((s.direction + 180) % 360)}°)`], ['Shadow length on flat ground', s.height < 3 ? 'very long' : `about ${(1 / Math.tan(s.height * R)).toFixed(1)} times the object’s height`]);
      const num = id => { const v = get(P, id); return typeof v === 'number' && v > 0 && isFinite(v) ? v : 0; }, isoV = get(P, 0x8827), iso = Array.isArray(isoV) ? isoV[0] : num(0x8827), t = num(0x829a), f = num(0x829d), flash = get(P, 0x9209) & 1;
      if (t && f && iso > 0 && !flash) { const light = 2 * Math.log2(f) - Math.log2(t) - Math.log2(iso / 100); out.light = light; out.rows.push(['Brightness the camera metered', `${light.toFixed(1)} (${light >= 12 ? 'like daylight' : light >= 8 ? 'like shade or a bright room' : light >= 4 ? 'like indoors' : 'dark'})`]); const tech = `light value ${light.toFixed(1)}; sun ${s.height.toFixed(0)}°`; if (light >= 12.5 && s.height < -6) out.odd.push({ text: 'It was as bright as daylight, but the sun was down at that place and time', tech: tech + '. The time or place may be wrong. Photos of the moon, stage lights or bright screens can also do this.' }); else if (light >= 12 && s.height > 3) out.agree.push({ text: 'The scene was as bright as daylight, and the sun was up', tech }); }
    } return out;
  };
}

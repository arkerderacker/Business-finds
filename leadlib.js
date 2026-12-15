/*
 * leadlib.js — shared logic used by BOTH the browser app and the Node refresh script.
 *  - buildOverpassQuery(): the query that finds Singapore businesses with no website
 *  - normalizeElement():   turns one raw OpenStreetMap element into a clean lead (or null)
 *  - isOpenNow():          reads OpenStreetMap "opening_hours" text, in Singapore time
 *  - small helpers (phone formatting, distance)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LeadLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Overpass query                                                      */
  /* ------------------------------------------------------------------ */

  // Every one of these keys means "this business has a website listed".
  const WEBSITE_KEYS = ['website', 'contact:website', 'url', 'contact:url', 'operator:website'];

  function buildOverpassQuery() {
    // Skip anything with a website, and skip chains (they carry brand:wikidata).
    const noSite = '[!"website"][!"contact:website"][!"url"][!"contact:url"][!"operator:website"][!"brand:wikidata"]';
    const amenity =
      'restaurant|cafe|fast_food|bar|pub|ice_cream|clinic|dentist|doctors|veterinary|pharmacy|' +
      'childcare|kindergarten|prep_school|music_school|language_school|driving_school|dancing_school|' +
      'car_wash|car_rental|bicycle_rental|massage|beauty';
    const leisure = 'fitness_centre|sports_centre|dance|yoga|escape_game';
    const office =
      'lawyer|estate_agent|accountant|insurance|architect|travel_agent|tax_advisor|financial_advisor|' +
      'employment_agent|surveyor|notary';
    const tourism = 'guest_house|hostel|apartment|motel';

    return [
      '[out:json][timeout:300];',
      'area["ISO3166-1"="SG"][admin_level=2]->.sg;',
      '(',
      `  nwr(area.sg)["name"]["shop"]["shop"!~"^(vacant|mall)$"]${noSite};`,
      `  nwr(area.sg)["name"]["amenity"~"^(${amenity})$"]${noSite};`,
      `  nwr(area.sg)["name"]["craft"]${noSite};`,
      `  nwr(area.sg)["name"]["healthcare"]${noSite};`,
      `  nwr(area.sg)["name"]["leisure"~"^(${leisure})$"]${noSite};`,
      `  nwr(area.sg)["name"]["office"~"^(${office})$"]${noSite};`,
      `  nwr(area.sg)["name"]["tourism"~"^(${tourism})$"]${noSite};`,
      ');',
      'out meta center;',
    ].join('\n');
  }

  /* ------------------------------------------------------------------ */
  /* Categories                                                          */
  /* ------------------------------------------------------------------ */

  const LABELS = {
    hairdresser: 'Hair salon', beauty: 'Beauty salon', fast_food: 'Fast food', doctors: 'Clinic / GP',
    clinic: 'Clinic', dentist: 'Dentist', veterinary: 'Vet', fitness_centre: 'Gym / fitness',
    sports_centre: 'Sports centre', prep_school: 'Tuition / prep school', childcare: 'Childcare',
    kindergarten: 'Kindergarten', mobile_phone: 'Mobile phone shop', car_repair: 'Car repair',
    estate_agent: 'Property agent', travel_agent: 'Travel agency', guest_house: 'Guest house',
    convenience: 'Minimart', massage: 'Massage', tax_advisor: 'Tax advisor', financial_advisor: 'Financial advisor',
    employment_agent: 'Employment agency', music_school: 'Music school', language_school: 'Language school',
    driving_school: 'Driving school', dancing_school: 'Dance school', ice_cream: 'Ice cream',
    car_wash: 'Car wash', car_rental: 'Car rental', bicycle_rental: 'Bicycle rental',
  };
  const ICONS = {
    restaurant: '🍽️', cafe: '☕', fast_food: '🍔', bar: '🍺', pub: '🍺', ice_cream: '🍦', bakery: '🥐',
    hairdresser: '💇', beauty: '💅', massage: '💆', clothes: '👗', florist: '💐', electronics: '🔌',
    mobile_phone: '📱', car_repair: '🔧', laundry: '🧺', pet: '🐾', veterinary: '🐾', supermarket: '🛒',
    convenience: '🏪', tailor: '🧵', clinic: '🩺', doctors: '🩺', dentist: '🦷', pharmacy: '💊',
    fitness_centre: '🏋️', sports_centre: '🏟️', dance: '💃', yoga: '🧘', kindergarten: '🎓', childcare: '🧸',
    prep_school: '🎓', music_school: '🎵', language_school: '🗣️', driving_school: '🚗', dancing_school: '💃',
    car_wash: '🚿', car_rental: '🚙', estate_agent: '🏠', lawyer: '⚖️', accountant: '🧮', insurance: '🛡️',
    travel_agent: '✈️', guest_house: '🛏️', hostel: '🛏️', apartment: '🛏️', jewelry: '💍', optician: '👓',
    books: '📚', furniture: '🛋️', hardware: '🔨', bag: '👜', shoes: '👟', gift: '🎁', toys: '🧸',
  };
  const DEFAULT_ICONS = {
    shop: '🛍️', amenity: '📍', craft: '🛠️', healthcare: '🩺', leisure: '🏃', office: '💼', tourism: '🛏️',
  };

  function titleCase(s) {
    const t = String(s).replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function categoryOf(tags) {
    const order = ['shop', 'amenity', 'craft', 'healthcare', 'leisure', 'office', 'tourism'];
    for (const k of order) {
      const v = tags[k];
      if (v && v !== 'yes') {
        return { label: LABELS[v] || titleCase(v), icon: ICONS[v] || DEFAULT_ICONS[k] };
      }
    }
    for (const k of order) {
      if (tags[k]) return { label: titleCase(k), icon: DEFAULT_ICONS[k] };
    }
    return { label: 'Other', icon: '📍' };
  }

  /* ------------------------------------------------------------------ */
  /* Phones, addresses, links                                            */
  /* ------------------------------------------------------------------ */

  // Returns "+65 9123 4567" for Singapore numbers, a cleaned string for other
  // international numbers, or null if it doesn't look like a phone number.
  function normalizePhone(raw) {
    if (!raw) return null;
    let s = String(raw).replace(/[^\d+]/g, '');
    if (s.startsWith('+65')) s = s.slice(3);
    else if (/^65\d{8}$/.test(s)) s = s.slice(2);
    else if (s.startsWith('0065')) s = s.slice(4);
    if (/^\d{8}$/.test(s) && /^[3689]/.test(s)) return `+65 ${s.slice(0, 4)} ${s.slice(4)}`;
    if (s.startsWith('+') && s.length >= 9) return s; // some other country
    return null;
  }

  function splitPhones(tags) {
    const raw = [tags.phone, tags['contact:phone'], tags['contact:mobile'], tags.mobile]
      .filter(Boolean)
      .join(';')
      .split(/[;,/]/);
    const out = [];
    for (const r of raw) {
      const p = normalizePhone(r);
      if (p && !out.includes(p)) out.push(p);
    }
    return out;
  }

  // Singapore mobile numbers start with 8 or 9 — those can use WhatsApp.
  function isSgMobile(phone) {
    return /^\+65 [89]\d{3} \d{4}$/.test(phone || '');
  }
  function whatsappUrl(phone) {
    return 'https://wa.me/' + String(phone).replace(/\D/g, '');
  }

  function buildAddress(tags) {
    if (tags['addr:full']) return tags['addr:full'];
    const parts = [];
    const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
    if (street) parts.push(street);
    let unit = tags['addr:unit'];
    if (!unit && tags['addr:level'] && tags['addr:flats']) unit = `${tags['addr:level']}-${tags['addr:flats']}`;
    if (unit) parts.push(/^\d+-\d+$/.test(unit) ? '#' + unit : unit);
    if (tags['addr:postcode']) parts.push('Singapore ' + tags['addr:postcode']);
    return parts.join(', ');
  }

  function socialUrl(value, base) {
    if (!value) return null;
    const v = String(value).trim().split(';')[0].trim();
    if (!v) return null;
    if (/^https?:\/\//i.test(v)) return v;
    if (/^(www\.)?(facebook|instagram)\.com/i.test(v)) return 'https://' + v.replace(/^www\./i, '');
    return base + v.replace(/^@/, '');
  }

  function safeHttpsUrl(v) {
    if (!v) return null;
    const s = String(v).trim();
    return /^https:\/\/\S+$/i.test(s) ? s : null;
  }

  /* ------------------------------------------------------------------ */
  /* Normalising one OpenStreetMap element                               */
  /* ------------------------------------------------------------------ */

  function normalizeElement(el) {
    const tags = el && el.tags;
    if (!tags || !tags.name) return null;
    if (WEBSITE_KEYS.some((k) => tags[k])) return null; // it has a website
    if (tags['brand:wikidata']) return null; // chain
    if (tags.shop === 'vacant' || tags.opening_hours === 'off') return null;

    const lat = el.lat !== undefined ? el.lat : el.center && el.center.lat;
    const lon = el.lon !== undefined ? el.lon : el.center && el.center.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') return null;

    const cat = categoryOf(tags);
    return {
      id: `${el.type}/${el.id}`,
      name: tags.name,
      cat: cat.label,
      icon: cat.icon,
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      address: buildAddress(tags),
      phones: splitPhones(tags),
      email: tags.email || tags['contact:email'] || null,
      hours: tags.opening_hours || null,
      facebook: socialUrl(tags['contact:facebook'] || tags.facebook, 'https://facebook.com/'),
      instagram: socialUrl(tags['contact:instagram'] || tags.instagram, 'https://instagram.com/'),
      image: safeHttpsUrl(tags.image),
      updated: el.timestamp ? String(el.timestamp).slice(0, 10) : null,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Opening hours (the common subset of OpenStreetMap's format)         */
  /* ------------------------------------------------------------------ */

  const DAY_INDEX = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const DAY_PART = '(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?';
  const DAYS_RE = new RegExp(`^(${DAY_PART}(?:\\s*,\\s*${DAY_PART})*)\\s*(.*)$`);
  const RANGE = '\\d{1,2}:\\d{2}\\s*-\\s*\\d{1,2}:\\d{2}';
  const TIMES_RE = new RegExp(`^${RANGE}(?:\\s*,\\s*${RANGE})*$`);

  function parseDaySpec(spec) {
    const days = new Set();
    for (const tok of spec.split(',').map((t) => t.trim())) {
      if (tok === 'PH') continue; // public holidays: ignored
      const [a, b] = tok.split('-');
      const start = DAY_INDEX[a];
      if (b === undefined) {
        days.add(start);
      } else {
        const end = DAY_INDEX[b];
        for (let d = start; ; d = (d + 1) % 7) {
          days.add(d);
          if (d === end) break;
        }
      }
    }
    return days;
  }

  function toMinutes(h, m) {
    return Number(h) * 60 + Number(m);
  }

  // Returns an array of 7 entries (Sun..Sat). Each is null (no rule => closed)
  // or an array of [startMin, endMin] ranges. Returns null if text can't be read.
  function parseHours(text) {
    if (!text) return null;
    const str = String(text).trim();
    if (/^24\/7$/i.test(str)) return Array(7).fill([[0, 1440]]);

    const perDay = Array(7).fill(null);
    let anyRule = false;
    for (const ruleRaw of str.split(';')) {
      const rule = ruleRaw.trim();
      if (!rule) continue;
      let days = new Set([0, 1, 2, 3, 4, 5, 6]);
      let rest = rule;
      const m = rule.match(DAYS_RE);
      if (m) {
        days = parseDaySpec(m[1]);
        rest = m[2].trim();
      }
      let ranges;
      if (/^(off|closed)$/i.test(rest)) {
        ranges = [];
      } else if (/^24\/7$/i.test(rest)) {
        ranges = [[0, 1440]];
      } else if (TIMES_RE.test(rest)) {
        ranges = [...rest.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)].map((x) => [
          toMinutes(x[1], x[2]),
          toMinutes(x[3], x[4]),
        ]);
      } else {
        return null; // something we don't understand (sunrise, "by appointment", ...)
      }
      for (const d of days) {
        perDay[d] = ranges; // later rules override earlier ones
        anyRule = true;
      }
    }
    return anyRule ? perDay : null;
  }

  function singaporeNow(date) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Singapore',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const wd = parts.find((p) => p.type === 'weekday').value;
    let h = Number(parts.find((p) => p.type === 'hour').value);
    if (h === 24) h = 0;
    const mi = Number(parts.find((p) => p.type === 'minute').value);
    return { day: DAY_NAMES.indexOf(wd), minutes: h * 60 + mi };
  }

  // true = open, false = closed, null = unknown (no hours, or we can't read them)
  function isOpenNow(hoursText, date) {
    const perDay = parseHours(hoursText);
    if (!perDay) return null;
    const { day, minutes } = singaporeNow(date || new Date());
    const today = perDay[day] || [];
    for (const [s, e] of today) {
      if (e > s ? minutes >= s && minutes < e : minutes >= s) return true; // overnight: runs past midnight
    }
    const yesterday = perDay[(day + 6) % 7] || [];
    for (const [s, e] of yesterday) {
      if (e <= s && minutes < e) return true; // yesterday's overnight shift still going
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Distance                                                            */
  /* ------------------------------------------------------------------ */

  function distanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const a =
      Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  return {
    buildOverpassQuery,
    normalizeElement,
    normalizePhone,
    isSgMobile,
    whatsappUrl,
    parseHours,
    isOpenNow,
    distanceKm,
    categoryOf,
  };
});

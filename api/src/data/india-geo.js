"use strict";
/**
 * India: states, union territories and their cities.
 *
 * Reference data, deliberately a flat file rather than a table. It changes on
 * the timescale of acts of Parliament, every tenant needs the identical copy,
 * and putting it in the database would mean seeding it, migrating it and
 * eventually finding one tenant's spelling of "Bengaluru" drifting from
 * another's. Read-only and shared is the honest shape for it.
 *
 * `code` is the RTO / ISO-3166-2 state code: the two letters a registration
 * plate starts with, which is how a dispatcher actually recognises a state.
 *
 * City coverage is district headquarters plus the towns a cab fleet is asked
 * for by name. It is deepest across the north, where Pulpit runs; elsewhere it
 * carries the cities that appear in real bookings. It is not exhaustive, and
 * the screens that use it always allow a city that is not on the list:
 * a directory that refuses a real address is worse than no directory.
 */

const STATES = [
  { state: "Andhra Pradesh", code: "AP", cities: ["Visakhapatnam", "Vijayawada", "Guntur", "Nellore", "Kurnool", "Rajahmundry", "Tirupati", "Kadapa", "Kakinada", "Anantapur", "Eluru", "Ongole", "Chittoor", "Machilipatnam", "Srikakulam", "Vizianagaram", "Amaravati"] },
  { state: "Arunachal Pradesh", code: "AR", cities: ["Itanagar", "Naharlagun", "Pasighat", "Tawang", "Ziro", "Bomdila", "Tezu", "Along"] },
  { state: "Assam", code: "AS", cities: ["Guwahati", "Silchar", "Dibrugarh", "Jorhat", "Nagaon", "Tinsukia", "Tezpur", "Bongaigaon", "Dhubri", "Sivasagar", "Goalpara", "Karimganj", "Diphu", "Haflong"] },
  { state: "Bihar", code: "BR", cities: ["Patna", "Gaya", "Bhagalpur", "Muzaffarpur", "Darbhanga", "Purnia", "Ara", "Begusarai", "Katihar", "Munger", "Chhapra", "Sasaram", "Hajipur", "Bettiah", "Motihari", "Siwan", "Samastipur", "Nalanda", "Bodh Gaya"] },
  { state: "Chhattisgarh", code: "CG", cities: ["Raipur", "Bhilai", "Bilaspur", "Korba", "Durg", "Rajnandgaon", "Raigarh", "Jagdalpur", "Ambikapur", "Dhamtari", "Mahasamund"] },
  { state: "Goa", code: "GA", cities: ["Panaji", "Margao", "Vasco da Gama", "Mapusa", "Ponda", "Calangute", "Candolim", "Anjuna", "Dabolim"] },
  { state: "Gujarat", code: "GJ", cities: ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Bhavnagar", "Jamnagar", "Gandhinagar", "Junagadh", "Anand", "Nadiad", "Bharuch", "Navsari", "Mehsana", "Morbi", "Surendranagar", "Vapi", "Valsad", "Porbandar", "Palanpur", "Bhuj", "Gandhidham", "Veraval", "Dwarka", "Somnath", "Statue of Unity"] },
  { state: "Haryana", code: "HR", cities: ["Gurugram", "Faridabad", "Panipat", "Ambala", "Yamunanagar", "Rohtak", "Hisar", "Karnal", "Sonipat", "Panchkula", "Bhiwani", "Sirsa", "Bahadurgarh", "Jind", "Kurukshetra", "Rewari", "Palwal", "Kaithal", "Narnaul", "Manesar", "Dharuhera", "Bawal"] },
  { state: "Himachal Pradesh", code: "HP", cities: ["Shimla", "Dharamshala", "Manali", "Kullu", "Solan", "Mandi", "Bilaspur", "Hamirpur", "Una", "Chamba", "Kangra", "Palampur", "Baddi", "Nahan", "Kasauli", "Dalhousie", "Kufri", "Kaza", "Reckong Peo", "Parwanoo", "McLeodganj"] },
  { state: "Jharkhand", code: "JH", cities: ["Ranchi", "Jamshedpur", "Dhanbad", "Bokaro", "Deoghar", "Hazaribagh", "Giridih", "Ramgarh", "Phusro", "Medininagar", "Chaibasa"] },
  { state: "Karnataka", code: "KA", cities: ["Bengaluru", "Mysuru", "Hubballi", "Dharwad", "Mangaluru", "Belagavi", "Kalaburagi", "Davanagere", "Ballari", "Vijayapura", "Shivamogga", "Tumakuru", "Udupi", "Hassan", "Raichur", "Bidar", "Chikkamagaluru", "Hampi", "Coorg", "Madikeri"] },
  { state: "Kerala", code: "KL", cities: ["Thiruvananthapuram", "Kochi", "Kozhikode", "Thrissur", "Kollam", "Alappuzha", "Palakkad", "Kannur", "Kottayam", "Malappuram", "Pathanamthitta", "Idukki", "Munnar", "Wayanad", "Kumarakom", "Varkala", "Guruvayur"] },
  { state: "Madhya Pradesh", code: "MP", cities: ["Bhopal", "Indore", "Jabalpur", "Gwalior", "Ujjain", "Sagar", "Dewas", "Satna", "Ratlam", "Rewa", "Katni", "Singrauli", "Burhanpur", "Khandwa", "Morena", "Bhind", "Chhindwara", "Vidisha", "Shivpuri", "Sehore", "Mandsaur", "Khajuraho", "Orchha", "Pachmarhi", "Omkareshwar", "Maheshwar"] },
  { state: "Maharashtra", code: "MH", cities: ["Mumbai", "Pune", "Nagpur", "Nashik", "Thane", "Aurangabad", "Solapur", "Kolhapur", "Amravati", "Navi Mumbai", "Sangli", "Jalgaon", "Akola", "Latur", "Ahmednagar", "Chandrapur", "Nanded", "Satara", "Ratnagiri", "Lonavala", "Mahabaleshwar", "Shirdi", "Alibaug", "Panvel", "Vasai-Virar", "Kalyan"] },
  { state: "Manipur", code: "MN", cities: ["Imphal", "Thoubal", "Bishnupur", "Churachandpur", "Ukhrul", "Senapati"] },
  { state: "Meghalaya", code: "ML", cities: ["Shillong", "Tura", "Jowai", "Nongstoin", "Cherrapunji", "Dawki", "Baghmara"] },
  { state: "Mizoram", code: "MZ", cities: ["Aizawl", "Lunglei", "Champhai", "Serchhip", "Kolasib", "Saiha"] },
  { state: "Nagaland", code: "NL", cities: ["Kohima", "Dimapur", "Mokokchung", "Tuensang", "Wokha", "Zunheboto", "Mon"] },
  { state: "Odisha", code: "OD", cities: ["Bhubaneswar", "Cuttack", "Rourkela", "Berhampur", "Sambalpur", "Puri", "Balasore", "Bhadrak", "Baripada", "Jharsuguda", "Angul", "Koraput", "Konark", "Paradip"] },
  { state: "Punjab", code: "PB", cities: ["Ludhiana", "Amritsar", "Jalandhar", "Patiala", "Bathinda", "Mohali", "Hoshiarpur", "Pathankot", "Moga", "Firozpur", "Batala", "Khanna", "Phagwara", "Kapurthala", "Sangrur", "Barnala", "Rupnagar", "Fatehgarh Sahib", "Anandpur Sahib", "Zirakpur"] },
  { state: "Rajasthan", code: "RJ", cities: ["Jaipur", "Jodhpur", "Udaipur", "Kota", "Ajmer", "Bikaner", "Bhilwara", "Alwar", "Sikar", "Pali", "Sri Ganganagar", "Jhunjhunu", "Bharatpur", "Chittorgarh", "Barmer", "Nagaur", "Hanumangarh", "Banswara", "Dausa", "Tonk", "Jaisalmer", "Mount Abu", "Pushkar", "Ranthambore", "Sawai Madhopur", "Bundi", "Kishangarh", "Neemrana", "Behror", "Shahpura"] },
  { state: "Sikkim", code: "SK", cities: ["Gangtok", "Namchi", "Gyalshing", "Mangan", "Pelling", "Lachung", "Ravangla"] },
  { state: "Tamil Nadu", code: "TN", cities: ["Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem", "Tirunelveli", "Tiruppur", "Erode", "Vellore", "Thoothukudi", "Thanjavur", "Dindigul", "Kanchipuram", "Cuddalore", "Nagercoil", "Hosur", "Ooty", "Kodaikanal", "Rameswaram", "Kanyakumari", "Mahabalipuram", "Yercaud"] },
  { state: "Telangana", code: "TS", cities: ["Hyderabad", "Warangal", "Nizamabad", "Karimnagar", "Khammam", "Ramagundam", "Mahbubnagar", "Nalgonda", "Adilabad", "Secunderabad", "Siddipet", "Suryapet"] },
  { state: "Tripura", code: "TR", cities: ["Agartala", "Udaipur", "Dharmanagar", "Kailashahar", "Belonia", "Ambassa"] },
  { state: "Uttar Pradesh", code: "UP", cities: ["Lucknow", "Kanpur", "Ghaziabad", "Agra", "Varanasi", "Meerut", "Prayagraj", "Bareilly", "Aligarh", "Moradabad", "Saharanpur", "Gorakhpur", "Noida", "Greater Noida", "Firozabad", "Jhansi", "Muzaffarnagar", "Mathura", "Vrindavan", "Ayodhya", "Rampur", "Shahjahanpur", "Farrukhabad", "Hapur", "Etawah", "Mirzapur", "Bulandshahr", "Sitapur", "Bahraich", "Unnao", "Jaunpur", "Faizabad", "Sultanpur", "Chitrakoot", "Barabanki", "Amroha", "Fatehpur", "Hardoi", "Basti", "Deoria", "Ballia", "Azamgarh", "Sonbhadra", "Banda"] },
  { state: "Uttarakhand", code: "UK", cities: ["Dehradun", "Haridwar", "Rishikesh", "Haldwani", "Rudrapur", "Kashipur", "Roorkee", "Nainital", "Mussoorie", "Almora", "Pithoragarh", "Pauri", "Srinagar", "Kotdwar", "Ramnagar", "Jim Corbett", "Auli", "Joshimath", "Badrinath", "Kedarnath", "Gangotri", "Yamunotri", "Chamoli", "Bageshwar", "Champawat", "Tehri", "Ranikhet", "Kausani", "Munsiyari"] },
  { state: "West Bengal", code: "WB", cities: ["Kolkata", "Howrah", "Durgapur", "Asansol", "Siliguri", "Bardhaman", "Malda", "Kharagpur", "Haldia", "Darjeeling", "Kalimpong", "Jalpaiguri", "Cooch Behar", "Krishnanagar", "Berhampore", "Bankura", "Purulia", "Digha", "Shantiniketan"] },

  // ---- Union territories ----
  { state: "Andaman and Nicobar Islands", code: "AN", ut: true, cities: ["Port Blair", "Havelock Island", "Neil Island", "Diglipur", "Mayabunder", "Car Nicobar"] },
  { state: "Chandigarh", code: "CH", ut: true, cities: ["Chandigarh"] },
  { state: "Dadra and Nagar Haveli and Daman and Diu", code: "DD", ut: true, cities: ["Silvassa", "Daman", "Diu"] },
  { state: "Delhi", code: "DL", ut: true, cities: ["New Delhi", "Delhi", "Dwarka", "Rohini", "Saket", "Karol Bagh", "Connaught Place", "Pitampura", "Janakpuri", "Vasant Kunj", "Mayur Vihar", "Shahdara", "Narela", "Najafgarh", "IGI Airport"] },
  { state: "Jammu and Kashmir", code: "JK", ut: true, cities: ["Srinagar", "Jammu", "Anantnag", "Baramulla", "Udhampur", "Kathua", "Sopore", "Gulmarg", "Pahalgam", "Sonamarg", "Katra", "Poonch", "Rajouri", "Kupwara"] },
  { state: "Ladakh", code: "LA", ut: true, cities: ["Leh", "Kargil", "Nubra", "Diskit", "Pangong"] },
  { state: "Lakshadweep", code: "LD", ut: true, cities: ["Kavaratti", "Agatti", "Minicoy", "Andrott"] },
  { state: "Puducherry", code: "PY", ut: true, cities: ["Puducherry", "Karaikal", "Yanam", "Mahe", "Auroville"] },
];

/**
 * The names people actually type, mapped to the names the directory holds.
 * Renamings stick around for decades in habit, in printed letterheads and in
 * every customer over forty: a lookup that only knows "Bengaluru" fails on
 * most real input.
 */
const CITY_ALIASES = {
  bombay: "Mumbai", calcutta: "Kolkata", madras: "Chennai", bangalore: "Bengaluru",
  baroda: "Vadodara", poona: "Pune", trivandrum: "Thiruvananthapuram", cochin: "Kochi",
  mysore: "Mysuru", gurgaon: "Gurugram", allahabad: "Prayagraj", "new bombay": "Navi Mumbai",
  banaras: "Varanasi", benares: "Varanasi", pondicherry: "Puducherry", panjim: "Panaji",
  quilon: "Kollam", calicut: "Kozhikode", trichy: "Tiruchirappalli", vizag: "Visakhapatnam",
  mangalore: "Mangaluru", belgaum: "Belagavi", gulbarga: "Kalaburagi", hubli: "Hubballi",
  bellary: "Ballari", bijapur: "Vijayapura", shimoga: "Shivamogga", tumkur: "Tumakuru",
  simla: "Shimla", mussourie: "Mussoorie", faizabad: "Ayodhya", gauhati: "Guwahati",
};

/** Former names, and what Google's geocoder calls some states. */
const STATE_ALIASES = {
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  "national capital territory of delhi": "Delhi",
  "nct of delhi": "Delhi",
  "new delhi": "Delhi",
  "delhi ncr": "Delhi",
  "jammu & kashmir": "Jammu and Kashmir",
  "andaman & nicobar islands": "Andaman and Nicobar Islands",
  "dadra and nagar haveli": "Dadra and Nagar Haveli and Daman and Diu",
  "daman and diu": "Dadra and Nagar Haveli and Daman and Diu",
  "tamilnadu": "Tamil Nadu",
};

// Built once at require time: the list never changes at runtime.
const CITY_COUNT = STATES.reduce((n, s) => n + s.cities.length, 0);
const STATE_OF_CITY = new Map();
for (const s of STATES) for (const c of s.cities) if (!STATE_OF_CITY.has(c.toLowerCase())) STATE_OF_CITY.set(c.toLowerCase(), s.state);
const BY_NAME = new Map(STATES.map((s) => [s.state.toLowerCase(), s]));
const BY_CODE = new Map(STATES.map((s) => [s.code, s]));

const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

/** The state a city sits in, or null when the directory has never heard of it. */
function stateOfCity(city) {
  const key = norm(city);
  if (!key) return null;
  return STATE_OF_CITY.get(key) || STATE_OF_CITY.get(norm(CITY_ALIASES[key])) || null;
}

/** A state by name, former name, or two-letter code. */
function findState(nameOrCode) {
  const key = norm(nameOrCode);
  if (!key) return null;
  return (
    BY_CODE.get(String(nameOrCode).trim().toUpperCase()) ||
    BY_NAME.get(key) ||
    BY_NAME.get(norm(STATE_ALIASES[key])) ||
    null
  );
}

/**
 * Pick a state out of a free-text address like "Ahmedabad, Gujarat, India".
 *
 * Matched on whole words only, longest name first: without the word boundary
 * "Goa" hits inside "Goalpara", and without the length ordering a plain
 * "Delhi" would win over the more specific string it is embedded in.
 * Two-letter codes are deliberately NOT matched here: "AP" and "GA" occur in
 * ordinary addresses far too often to be evidence of anything.
 */
const NAMES_BY_LENGTH = [
  ...STATES.map((s) => [s.state, s.state]),
  ...Object.entries(STATE_ALIASES).map(([alias, real]) => [alias, real]),
].sort((a, b) => b[0].length - a[0].length);

function stateInText(text) {
  const hay = norm(text);
  if (!hay) return null;
  for (const [needle, real] of NAMES_BY_LENGTH) {
    const re = new RegExp(`(^|[^a-z])${norm(needle).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`);
    if (re.test(hay)) return findState(real);
  }
  return null;
}

/** Cities of one state, or every city when no state is named. */
function citiesOf(state) {
  if (!state) return [...STATE_OF_CITY.keys()].length ? STATES.flatMap((s) => s.cities).sort() : [];
  const hit = STATES.find((s) => s.state.toLowerCase() === String(state).trim().toLowerCase());
  return hit ? [...hit.cities] : [];
}

module.exports = {
  STATES, CITY_COUNT, CITY_ALIASES, STATE_ALIASES,
  stateOfCity, citiesOf, findState, stateInText,
};

/** What people type, and what is written on the product. Every word of one line means the same. */
const SAME = `doodh dudh दूध milk|dahi दही curd yogurt|makhan makkhan मक्खन butter|paneer पनीर|cheez cheese चीज़|ghee घी|anda ande अंडा अंडे egg|malai मलाई cream
aloo aaloo alu आलू potato|pyaz pyaaz प्याज onion|tamatar टमाटर tomato|gajar गाजर carrot|palak पालक spinach|gobhi gobi गोभी cauliflower cabbage|matar मटर peas|bhindi भिंडी okra|baingan बैंगन brinjal|mirch mirchi मिर्च chilli chili|adrak अदरक ginger|lehsun lahsun लहसुन garlic|nimbu नींबू lemon|kheera खीरा cucumber|dhaniya धनिया coriander|sabzi sabji सब्ज़ी सब्जी vegetable
kela केला banana|seb सेब apple|aam आम mango|santra संतरा orange|angoor अंगूर grapes|anar अनार pomegranate|phal फल fruit
chawal चावल rice|aata atta आटा flour|maida मैदा|besan बेसन gram|daal dal दाल lentil pulses|chini cheeni shakkar चीनी sugar|namak नमक salt|tel तेल oil|sarson सरसों mustard|haldi हल्दी turmeric|jeera जीरा cumin|masala मसाला spice|gud gur गुड़ jaggery|shahad शहद honey|chai चाय tea|kofi कॉफ़ी coffee|bread double-roti ब्रेड|biskut biscuit बिस्कुट cookies|namkeen नमकीन snacks bhujia|mithai मिठाई sweet|pani paani पानी water|badam बादाम almond|kaju काजू cashew|kishmish किशमिश raisin
sabun साबुन soap|shampu shampoo शैंपू|manjan मंजन toothpaste|surf detergent सर्फ|jhadu झाड़ू broom|agarbatti अगरबत्ती incense|machis माचिस matchbox
joota joote juta jute जूता जूते shoe|chappal चप्पल slipper sandal|kapda kapde कपड़ा कपड़े clothes|kameez shirt कमीज़|pant patloon पैंट trouser|moza moze मोज़े sock|botal bottle बोतल|kitab किताब book|khilona खिलौना toy
lal लाल red|kala काला black|safed सफ़ेद white|neela नीला blue|hara हरा green|peela पीला yellow|gulabi गुलाबी pink`
  .split(/[|\n]/).map((l) => l.trim().split(/\s+/));
const DICTIONARY = new Map<string, string[]>();
for (const words of SAME) for (const w of words) DICTIONARY.set(w, [...(DICTIONARY.get(w) ?? []), ...words]);

/** Each typed word, and its other names. "shoes" also finds "shoe". */
export function searchWords(q: string): { typed: string; others: string[] }[] {
  return q.toLowerCase().split(/[\s,]+/).filter(Boolean).slice(0, 6).map((w) => {
    const typed = w.length > 3 && /[a-z]s$/.test(w) ? w.slice(0, -1) : w;
    return { typed, others: [...new Set(DICTIONARY.get(w) ?? DICTIONARY.get(typed) ?? [])] };
  });
}

/** One letter wrong, missing, extra or swapped with the next. */
function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
/** What a misspelled word may have meant: "mlik" gives milk and its other names. */
export const guesses = (typed: string): string[] => typed.length < 4 ? [] : [...new Set([...DICTIONARY].filter(([w]) => w.length >= 4 && oneSlip(typed, w)).flatMap(([, words]) => words))];

// The website uses the translations of the Android app: Hindi.kt -> public/shop/hindi.js. Run `npm run hindi` after changing Hindi.kt or WEB below.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Texts that only the website has. */
const WEB = {
  "All brands": "सभी ब्रांड",
  "Nothing found": "कुछ नहीं मिला",
  "Show more": "और दिखाएँ",
  "Sort by": "क्रम",
  "In stock only": "सिर्फ़ उपलब्ध सामान",
  "Press the heart on a product to save it here.": "सामान यहाँ रखने के लिए उसके दिल पर दबाएँ।",
  "Made by": "निर्माता",
  "Shelf life": "कितने दिन चलता है",
  "All reviews": "सभी रिव्यू",
  "Show this picture": "यह फ़ोटो देखें",
  "We will tell you when it is back": "आने पर हम आपको बताएँगे",
  "Can be returned within {} days": "{} दिन के अंदर वापस कर सकते हैं",
  "Reviews": "रिव्यू",
  "Change your review": "अपना रिव्यू बदलें",
  "You can rate a product after it was delivered to you.": "सामान मिलने के बाद आप उसे रेटिंग दे सकते हैं।",
  "Your review (optional)": "आपका रिव्यू (ज़रूरी नहीं)",
  "Thank you for your review": "रिव्यू के लिए धन्यवाद",
  "A shop is closed now.": "एक दुकान अभी बंद है।",
  "Log in to order": "ऑर्डर के लिए लॉग इन करें",
  "Place order · {}": "ऑर्डर करें · {}",
  "Order {} · pay before {}": "ऑर्डर {} · {} से पहले पेमेंट करें",
  "A secure Razorpay page opens. Pay there by UPI, card or net banking and then come back here.": "Razorpay का सुरक्षित पेज खुलेगा। वहाँ UPI, कार्ड या नेट बैंकिंग से पेमेंट करें और फिर यहाँ लौट आएँ।",
  "We have sent a new code": "हमने नया कोड भेजा है",
  "Do you want to sell? Use our Android app and choose Vendor login.": "आप बेचना चाहते हैं? हमारा Android ऐप लें और वेंडर लॉगिन चुनें।",
  "We don't deliver to {} yet. Try one of the areas below.": "हम अभी {} में डिलीवरी नहीं करते। नीचे से कोई इलाका चुनें।",
  "Your saved addresses": "आपके सेव किए पते",
  "We deliver here": "हम यहाँ डिलीवरी करते हैं",
  "Deliver here": "यहाँ डिलीवर करें",
  "The exact place is saved": "सही जगह सेव है",
  "The exact place is saved with this address. Type the address too.": "इस पते के साथ सही जगह सेव होगी। पता भी लिखें।",
  "Copied. Paste it in a message.": "कॉपी हो गया। मैसेज में पेस्ट करें।",
  "Put Sukoon Mart on your home screen": "Sukoon Mart को होम स्क्रीन पर रखें",
  "Install": "इंस्टॉल करें",
  "In Safari, press the Share button and then Add to Home Screen.": "Safari में शेयर बटन दबाएँ, फिर Add to Home Screen चुनें।",
  "Create an account": "खाता बनाएँ",
  "This page does not exist": "यह पेज नहीं है",
  "Choose your area": "अपना इलाका चुनें",
  "Menu": "मेन्यू",
  "Go back": "वापस जाएँ",
  "Log in": "लॉग इन करें",
};
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
export function build() {
  const kt = readFileSync(at("../../android/core/src/main/kotlin/com/sukoonmart/core/ui/Hindi.kt"), "utf8");
  const all = { ...WEB, ...Object.fromEntries([...kt.matchAll(/^ {4}("(?:[^"\\]|\\.)*") to ("(?:[^"\\]|\\.)*"),?$/gm)].map(([, en, hi]) => [JSON.parse(en.replaceAll("\\$", "$")), JSON.parse(hi.replaceAll("\\$", "$"))])) };
  // Longer texts first, so that the most exact one is used.
  const lines = Object.entries(all).sort(([a], [b]) => b.length - a.length).map(([en, hi]) => `  ${JSON.stringify(en)}: ${JSON.stringify(hi)},`);
  return `// Made by \`npm run hindi\` from the Android app's Hindi.kt. Do not edit.\nexport const HINDI = {\n${lines.join("\n")}\n};\n`;
}
export const TARGET = at("../public/shop/hindi.js");
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(TARGET, build());

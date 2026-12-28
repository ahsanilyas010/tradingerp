// The words that a failure report is made of. The app writes a report with them (src/lib/failures.js) and this function
// keeps nothing else (readReport in handler.ts). A report must not hold anything a client typed and, because anyone can
// send one, it must not carry a letter or a link to the founder either.
export const whole = form => new RegExp(`^(?:${form})$`);

export const NAME = "[a-z-]{1,30}";                                   // a screen or an edition, as in the address
export const KIND = "[A-Za-z]{0,30}(?:Error|Exception)";
export const CODE = "(?:[0-9A-Z]{5}|PGRST\\d{3})";                    // the database's own
// Sentences that browsers, React and the database use. Only these words are sent, never what comes before or after them.
export const SENTENCE = /Cannot (?:read|set) propert(?:y|ies) of (?:undefined|null)|can't access property|is not an object|is not a function|is not a constructor|is not iterable|is not defined|Can't find variable|is (?:undefined|null)$|before initialization|Cannot convert undefined or null to object|Assignment to constant variable|Invalid (?:time value|array length|date|currency code)|Maximum call stack size exceeded|too much recursion|Reduce of empty array|circular structure|Unexpected (?:token|end of JSON input)|exceeded the quota|not a child of this node|Minified React error #\d{1,4}|statement timeout|permission denied for (?:table|function|schema) [a-z_]{1,63}|violates row-level security|schema cache/.source;

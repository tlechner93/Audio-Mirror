export const CATEGORIES = [
  'Groceries', 'Dining', 'Shopping', 'Transportation', 'Travel', 'Bills & Utilities',
  'Home', 'Health', 'Personal Care', 'Entertainment', 'Services', 'Fees & Interest',
  'Loan Payments', 'Taxes & Giving', 'Other', 'Income', 'Transfer',
];
// Neither counts as spending. "Transfer" covers card payments, which would
// otherwise count every card purchase twice.
export const NOT_SPENDING = ['Income', 'Transfer'];

const PRIMARY = {
  INCOME: 'Income', TRANSFER_IN: 'Transfer', TRANSFER_OUT: 'Transfer',
  LOAN_PAYMENTS: 'Loan Payments', BANK_FEES: 'Fees & Interest', ENTERTAINMENT: 'Entertainment',
  FOOD_AND_DRINK: 'Dining', GENERAL_MERCHANDISE: 'Shopping', HOME_IMPROVEMENT: 'Home',
  MEDICAL: 'Health', PERSONAL_CARE: 'Personal Care', GENERAL_SERVICES: 'Services',
  GOVERNMENT_AND_NON_PROFIT: 'Taxes & Giving', TRANSPORTATION: 'Transportation',
  TRAVEL: 'Travel', RENT_AND_UTILITIES: 'Bills & Utilities',
};

export function fromPlaid(pfc) {
  if (!pfc) return 'Other';
  if (pfc.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return 'Transfer';
  if (pfc.detailed === 'FOOD_AND_DRINK_GROCERIES') return 'Groceries';
  return PRIMARY[pfc.primary] ?? 'Other';
}

const KEYWORDS = [
  [/payment.*thank you|autopay|card payment|transfer|zelle/i, 'Transfer'],
  [/payroll|direct dep|salary|interest paid/i, 'Income'],
  [/grocer|market|kroger|safeway|aldi|trader joe|whole foods|publix/i, 'Groceries'],
  [/restaurant|cafe|coffee|starbucks|pizza|mcdonald|chipotle|doordash/i, 'Dining'],
  [/shell|chevron|exxon|fuel|uber|lyft|parking|transit/i, 'Transportation'],
  [/electric|water|internet|comcast|verizon|at&t|t-mobile|rent|utility/i, 'Bills & Utilities'],
  [/netflix|spotify|hulu|cinema|steam/i, 'Entertainment'],
  [/pharmacy|cvs|walgreens|dental|medical/i, 'Health'],
  [/amazon|target|walmart|best buy/i, 'Shopping'],
];

export function guess(name, amount) {
  const hit = KEYWORDS.find(([re]) => re.test(name));
  if (hit) return hit[1];
  return amount < 0 ? 'Income' : 'Other';
}

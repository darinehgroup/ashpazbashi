// What the program knows about common foods: their other names, where they are kept, for how long, and
// how heavy one of them is. The numbers are the usual ones for a home, on the careful side; a date on the
// package always counts more. A food that is not here works too, only without these.
import type { Unit, Weights } from './amounts.ts';
import { displayName, nameKey } from './normalize.ts';

export const PLACES = ['fridge', 'freezer', 'cabinet', 'storeroom', 'counter'] as const;

export type Place = (typeof PLACES)[number];

export const PLACE_LABELS: Record<Place, string> = {
  fridge: 'یخچال',
  freezer: 'فریزر',
  cabinet: 'کابینت',
  storeroom: 'انباری',
  counter: 'روی پیشخوان',
};

/** What kind of thing it is: where it stands in a shop, and beside what on a shelf. */
export const FOOD_KINDS = ['produce', 'meat', 'dairy', 'bread', 'dry', 'jar', 'spice', 'other'] as const;

export type FoodKind = (typeof FOOD_KINDS)[number];

export const FOOD_KIND_LABELS: Record<FoodKind, string> = {
  produce: 'میوه و سبزی',
  meat: 'گوشت، مرغ و ماهی',
  dairy: 'لبنیات و تخم‌مرغ',
  bread: 'نان',
  dry: 'برنج، حبوبات و خشکبار',
  jar: 'روغن، سس و کنسرو',
  spice: 'ادویه، قند و چای',
  other: 'چیزهای دیگر',
};

export type Food = {
  name: string;
  kind: FoodKind;
  /** Where it usually is. */
  place: Place;
  /** How many days it usually lasts in each place; without a number it is not known, or does not matter. */
  days: Partial<Record<Place, number>>;
  weights: Weights;
  /** How it is usually counted. */
  unit: Unit;
  /** Frozen, it needs hours to thaw. */
  thaws: boolean;
  /** Most kitchens have it, in no particular amount. */
  staple: boolean;
};

type Extra = Partial<Pick<Food, 'kind' | 'weights' | 'unit' | 'thaws' | 'staple'>>;

const foods: Food[] = [];
const byKey = new Map<string, Food>();
/** The kind of the foods that are being added. */
let kind: FoodKind = 'other';

/** The first name is the one that is shown; the others, separated by |, mean the same food. */
function add(names: string, days: Food['days'], extra: Extra = {}) {
  const all = names.split('|');
  const place = Object.keys(days)[0] as Place;
  const food = { name: all[0]!, kind, place, days, weights: {}, unit: 'g' as const, thaws: false, staple: false, ...extra };
  foods.push(food);
  for (const name of all) byKey.set(nameKey(name), food);
}

const each = (piece: number): Extra => ({ weights: { piece }, unit: 'piece' });
const liquid: Extra = { weights: { ml: 1 }, unit: 'ml' };
const powder = (ml: number): Extra => ({ weights: { ml } });
const herb: Extra = { weights: { bunch: 100 }, unit: 'g' };
const staple = (ml = 0.6): Extra => ({ weights: { ml }, staple: true });
const meat: Extra = { thaws: true };

// Meat and fish
kind = 'meat';
add('گوشت خورشتی|گوشت|گوشت گوسفندی|گوشت گوساله|گوشت آبگوشتی|گوشت قرمز|راسته گوساله|فیله گوساله', { fridge: 3, freezer: 180 }, meat);
add('گوشت چرخ‌کرده|چرخ‌کرده|گوشت چرخی', { fridge: 1, freezer: 90 }, meat);
add('ماهیچه|ماهیچه گوسفندی|گردن گوسفندی', { fridge: 3, freezer: 180 }, { thaws: true, weights: { piece: 400 } });
add('مرغ|سینه مرغ|ران مرغ|فیله مرغ|مرغ کامل|جوجه', { fridge: 2, freezer: 240 }, { thaws: true, weights: { piece: 250 } });
add('ماهی|ماهی سفید|فیله ماهی|ماهی شیر|ماهی هامور|ماهی قزل‌آلا|قزل‌آلا', { fridge: 1, freezer: 90 }, { thaws: true, weights: { piece: 200 } });
add('ماهی سالمون|سالمون|فیله سالمون', { fridge: 1, freezer: 60 }, { thaws: true, weights: { piece: 180 } });
add('میگو', { freezer: 90, fridge: 1 }, meat);
add('تن ماهی|کنسرو تن ماهی|کنسرو ماهی', { cabinet: 700 }, { kind: 'jar', ...each(150) });
add('سوسیس|کالباس|ژامبون|ژامبون مرغ|بیکن گوساله', { fridge: 5, freezer: 60 }, { weights: { piece: 50 } });

// Dairy and eggs
kind = 'dairy';
add('تخم‌مرغ', { fridge: 28 }, each(55));
add('شیر', { fridge: 5 }, liquid);
add('ماست|ماست چکیده|ماست یونانی|ماست پرچرب', { fridge: 10 }, powder(1.03));
add('دوغ', { fridge: 10 }, liquid);
add('خامه|خامه صبحانه|خامه آشپزی', { fridge: 7 }, powder(1));
add('کشک', { fridge: 14, cabinet: 180 }, powder(1.05));
add('کره', { fridge: 60, freezer: 180 }, powder(0.95));
add('پنیر|پنیر فتا|پنیر لیقوان|پنیر سفید', { fridge: 21 });
add('پنیر پیتزا|پنیر موزارلا|موزارلا', { fridge: 10, freezer: 120 });
add('پنیر پارمزان|پارمزان', { fridge: 60 }, powder(0.45));
add('پنیر خامه‌ای|پنیر ماسکارپونه|ماسکارپونه', { fridge: 10 }, powder(1));
add('پنیر گودا|پنیر چدار|پنیر ورقه‌ای', { fridge: 21 }, each(20));

// Vegetables
kind = 'produce';
add('پیاز|پیاز قرمز|پیاز زرد', { counter: 30, cabinet: 30, fridge: 45 }, each(150));
add('سیر|سیر تازه', { counter: 60, cabinet: 60, fridge: 60 }, { weights: { piece: 45, clove: 5 }, unit: 'clove' });
add('سیب‌زمینی', { cabinet: 30, storeroom: 45, counter: 14 }, each(170));
add('گوجه‌فرنگی|گوجه|گوجه‌فرنگی گیلاسی|گوجه گیلاسی', { fridge: 7, counter: 4 }, each(120));
add('خیار', { fridge: 7 }, each(100));
add('هویج', { fridge: 21 }, each(80));
add('بادمجان', { fridge: 6 }, each(220));
add('کدو سبز|کدو|کدو خورشتی', { fridge: 7 }, each(200));
add('فلفل دلمه‌ای|فلفل دلمه|فلفل دلمه‌ای قرمز|فلفل دلمه‌ای سبز', { fridge: 9 }, each(150));
add('فلفل تند|فلفل سبز|فلفل سبز تند|فلفل چیلی', { fridge: 10 }, each(10));
add('کرفس', { fridge: 10 }, { weights: { bunch: 600, piece: 60 } });
add('کاهو|کاهو رسمی|کاهو پیچ', { fridge: 6 }, each(350));
add('کلم|کلم سفید|کلم قرمز|کلم چینی', { fridge: 20 }, each(900));
add('گل‌کلم', { fridge: 8 }, each(700));
add('بروکلی|کلم بروکلی', { fridge: 5, freezer: 240 }, each(400));
add('اسفناج', { fridge: 4, freezer: 240 }, herb);
add('قارچ|قارچ دکمه‌ای', { fridge: 5 }, each(18));
add('لوبیا سبز', { fridge: 5, freezer: 240 });
add('نخودفرنگی', { freezer: 240, fridge: 4, cabinet: 700 });
add('ذرت|ذرت شیرین|کنسرو ذرت', { cabinet: 700, freezer: 240, fridge: 3 });
add('باقالی|باقلا', { freezer: 240, fridge: 4 });
add('چغندر|لبو', { fridge: 21 }, each(180));
add('آووکادو', { counter: 4, fridge: 5 }, each(200));
add('زنجبیل|زنجبیل تازه', { fridge: 21 }, powder(0.9));
add('جوانه لوبیا|جوانه ماش', { fridge: 3 });
add('پیازچه', { fridge: 6 }, { weights: { bunch: 100, piece: 15 }, unit: 'bunch' });
add('بامیه', { fridge: 3, freezer: 240 });
add('ریواس', { fridge: 5, freezer: 240 });
add('موسیر|موسیر خشک', { cabinet: 365 }, { kind: 'dry' });
add('برگ مو', { fridge: 3, freezer: 180, cabinet: 365 }, each(4));

// Herbs
add('سبزی قورمه|سبزی قورمه‌سبزی', { freezer: 240, fridge: 3 }, herb);
add('سبزی آش', { freezer: 240, fridge: 3 }, herb);
add('سبزی کوکو', { freezer: 240, fridge: 3 }, herb);
add('سبزی پلو|سبزی پلویی', { freezer: 240, fridge: 3 }, herb);
add('سبزی خوردن', { fridge: 4 }, herb);
add('جعفری', { fridge: 6, freezer: 180 }, herb);
add('گشنیز', { fridge: 5, freezer: 180 }, herb);
add('شوید|شوید تازه', { fridge: 5, freezer: 180 }, herb);
add('نعناع|نعنا', { fridge: 5 }, herb);
add('ریحان|ریحان تازه', { fridge: 4 }, herb);
add('تره', { fridge: 4, freezer: 180 }, herb);
add('تره‌فرنگی', { fridge: 10 }, each(150));
add('شوید خشک', { cabinet: 365 }, { kind: 'spice', ...powder(0.2) });
add('نعناع خشک|نعنا خشک', { cabinet: 365 }, { kind: 'spice', ...staple(0.2) });

// Fruit
add('لیمو ترش|لیمو تازه|لیموترش تازه', { fridge: 21, counter: 7 }, each(60));
add('سیب', { fridge: 40, counter: 10 }, each(170));
add('موز', { counter: 5 }, each(120));
add('پرتقال', { fridge: 21, counter: 10 }, each(180));
add('انار', { fridge: 30 }, each(250));
add('توت‌فرنگی', { fridge: 3, freezer: 240 }, each(15));
add('انبه', { counter: 5, fridge: 6 }, each(300));
add('به', { fridge: 45, counter: 10 }, each(250));
add('آلبالو', { fridge: 4, freezer: 240 });

// Grain, bread, pasta
kind = 'dry';
add('برنج|برنج ایرانی|برنج هاشمی|برنج طارم|برنج هندی|برنج باسماتی|برنج جاسمین', { cabinet: 365, storeroom: 365 }, powder(0.85));
add('برنج سوشی|برنج دانه گرد|برنج ریزوتو', { cabinet: 365 }, powder(0.85));
add('آرد|آرد گندم|آرد سفید', { cabinet: 180, storeroom: 180 }, powder(0.55));
add('آرد نخودچی|آرد نخود', { cabinet: 120 }, powder(0.45));
add('آرد سوخاری|پودر سوخاری', { cabinet: 180 }, powder(0.45));
add('آرد برنج', { cabinet: 180 }, powder(0.6));
add('نشاسته|نشاسته ذرت|نشاسته گندم', { cabinet: 365 }, powder(0.55));
add('جو دوسر|جو پرک', { cabinet: 240 }, powder(0.4));
add('جو|جو پوست‌کنده', { cabinet: 365 }, powder(0.8));
add('بلغور گندم|بلغور', { cabinet: 240 }, powder(0.75));
add('کینوا', { cabinet: 365 }, powder(0.75));
add('ماکارونی|اسپاگتی|پاستا|پنه|فتوچینی', { cabinet: 600, storeroom: 600 });
add('لازانیا|ورق لازانیا', { cabinet: 600 }, each(20));
add('رشته آش|رشته آشی', { cabinet: 180 });
add('رشته پلویی|رشته پلو', { cabinet: 180 });
add('نودل|رشته نودل|نودل برنجی|نودل تخم‌مرغی', { cabinet: 365 });
add('نان|نان لواش|نان سنگک|نان بربری|نان تافتون|لواش|سنگک|بربری', { counter: 2, freezer: 60 }, { kind: 'bread', ...each(200) });
add('نان تست|نان باگت|باگت|نان همبرگر|نان ساندویچی|نان پیتا', { counter: 4, freezer: 60 }, { kind: 'bread', ...each(50) });
add('نان تورتیلا|تورتیلا', { counter: 5, freezer: 60 }, { kind: 'bread', ...each(40) });
add('خمیر مایه|مایه خمیر', { cabinet: 365 }, { kind: 'spice', ...staple(0.6) });
add('بکینگ پودر', { cabinet: 365 }, { kind: 'spice', ...staple(0.9) });
add('بیسکویت|لیدی فینگر|بیسکوییت', { cabinet: 180 }, each(8));

// Legumes and nuts
add('نخود', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('نخود پخته|کنسرو نخود', { cabinet: 700, fridge: 4 }, powder(0.7));
add('لوبیا قرمز', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('لوبیا چیتی', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('لوبیا سفید', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('لپه', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('عدس|عدس قرمز|دال عدس', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('ماش', { cabinet: 540 }, powder(0.8));
add('باقالی زرد|باقلا زرد|لپه باقالی', { cabinet: 540, storeroom: 540 }, powder(0.8));
add('گردو|مغز گردو', { fridge: 180, cabinet: 60 }, powder(0.45));
add('بادام|خلال بادام', { cabinet: 180 }, powder(0.5));
add('خلال پسته|پسته', { cabinet: 180 }, powder(0.5));
add('بادام‌زمینی', { cabinet: 120 }, powder(0.6));
add('بادام هندی', { cabinet: 120 }, powder(0.55));
add('کنجد', { cabinet: 240 }, powder(0.6));
add('دانه چیا|تخم شربتی', { cabinet: 365 }, powder(0.65));

// Dried and sour
add('زرشک|زرشک خشک', { fridge: 240, cabinet: 120 }, powder(0.4));
add('لیمو عمانی', { cabinet: 365 }, each(6));
add('آلو بخارا|آلو|آلو خورشتی', { cabinet: 240 }, each(10));
add('کشمش', { cabinet: 240 }, powder(0.6));
add('خرما', { fridge: 180, cabinet: 60 }, each(10));
add('خلال پرتقال|خلال نارنج', { cabinet: 365 }, powder(0.3));
add('تمر هندی|تمر', { cabinet: 365 }, powder(1.1));
add('رب انار|رب انار ترش', { fridge: 365, cabinet: 365 }, { kind: 'jar', ...powder(1.3) });
add('رب گوجه‌فرنگی|رب گوجه|رب', { fridge: 21, cabinet: 540 }, { kind: 'jar', weights: { ml: 1.1 }, staple: true });
add('آب لیمو|آبلیمو|آب‌لیمو', { fridge: 120, cabinet: 365 }, { kind: 'jar', weights: { ml: 1 }, unit: 'ml', staple: true });
add('آب غوره|آبغوره', { fridge: 120, cabinet: 365 }, { kind: 'jar', ...liquid });
add('زیتون', { fridge: 21, cabinet: 540 }, { kind: 'jar', ...each(4) });
add('خیارشور', { fridge: 60, cabinet: 540 }, { kind: 'jar', ...each(40) });

// Oils, sauces and jars
kind = 'jar';
add('روغن|روغن مایع|روغن سرخ‌کردنی|روغن آفتابگردان|روغن حیوانی', { cabinet: 180 }, { weights: { ml: 0.92 }, unit: 'ml', staple: true });
add('روغن زیتون', { cabinet: 365 }, { weights: { ml: 0.92 }, unit: 'ml' });
add('روغن کنجد', { cabinet: 180 }, { weights: { ml: 0.92 }, unit: 'ml' });
add('سرکه|سرکه سفید|سرکه سیب|سرکه برنج', { cabinet: 700 }, { weights: { ml: 1 }, unit: 'ml', staple: true });
add('سرکه بالزامیک', { cabinet: 700 }, liquid);
add('سس سویا', { cabinet: 365, fridge: 540 }, liquid);
add('سس ماهی', { cabinet: 365 }, liquid);
add('سس صدفی|سس تریاکی', { fridge: 120 }, liquid);
add('سس تند|سس سریراچا|سس چیلی', { fridge: 180 }, liquid);
add('سس مایونز|مایونز', { fridge: 60 }, powder(0.95));
add('سس کچاپ|کچاپ', { fridge: 120 }, powder(1.1));
add('سس خردل|خردل', { fridge: 240 }, powder(1.05));
add('شیر نارگیل', { cabinet: 540, fridge: 4 }, liquid);
add('خمیر کاری|خمیر کاری سبز|خمیر کاری قرمز', { fridge: 90 }, powder(1.1));
add('خمیر میسو|میسو', { fridge: 240 }, powder(1.15));
add('ارده', { cabinet: 240 }, powder(1.05));
add('کره بادام‌زمینی', { cabinet: 180 }, powder(1.05));
add('عسل', { cabinet: 1000 }, powder(1.4));
add('مربا', { fridge: 120 }, powder(1.3));
add('کنسرو گوجه‌فرنگی|پوره گوجه‌فرنگی|گوجه کنسروی', { cabinet: 700, fridge: 5 }, powder(1));
add('شکلات تلخ|شکلات', { cabinet: 365 }, { kind: 'spice' });
add('گلاب', { cabinet: 540 }, { weights: { ml: 1 }, unit: 'ml' });
add('جلبک نوری|نوری', { cabinet: 365 }, { kind: 'dry', ...each(3) });
add('توفو', { fridge: 7 }, { kind: 'dairy' });
add('شیر خشک', { cabinet: 365 }, { kind: 'dairy', ...powder(0.5) });
add('شیر بادام|شیر سویا', { fridge: 7 }, { kind: 'dairy', ...liquid });

// What stands next to the stove
kind = 'spice';
add('نمک|نمک دریا', { cabinet: 2000 }, staple(1.2));
add('فلفل سیاه|فلفل', { cabinet: 700 }, staple(0.5));
add('فلفل قرمز|پودر فلفل قرمز|پاپریکا', { cabinet: 540 }, staple(0.5));
add('زردچوبه', { cabinet: 700 }, staple(0.6));
add('دارچین|پودر دارچین', { cabinet: 700 }, staple(0.55));
add('زیره|زیره سبز|پودر زیره', { cabinet: 540 }, staple(0.5));
add('ادویه|ادویه کاری|پودر کاری|گرام ماسالا|ادویه پلویی', { cabinet: 540 }, staple(0.5));
add('پودر تخم گشنیز|تخم گشنیز', { cabinet: 540 }, staple(0.45));
add('پودر سیر|پودر پیاز', { cabinet: 540 }, staple(0.55));
add('آویشن|پونه|پونه خشک|اورگانو', { cabinet: 540 }, staple(0.2));
add('گلپر', { cabinet: 540 }, staple(0.4));
add('سماق', { cabinet: 540 }, staple(0.5));
add('هل|پودر هل', { cabinet: 540 }, staple(0.45));
add('زعفران', { cabinet: 1000 }, powder(0.2));
add('برگ بو', { cabinet: 540 }, { weights: { piece: 0.3 }, unit: 'piece', staple: true });
add('شکر|قند', { cabinet: 1000 }, staple(0.85));
add('وانیل', { cabinet: 700 }, staple(0.5));
add('پودر کاکائو|کاکائو', { cabinet: 540 }, powder(0.45));
add('چای', { cabinet: 540 }, staple(0.35));
add('قهوه', { cabinet: 180 }, powder(0.4));

export const FOODS: readonly Food[] = foods;

const CACHED_NAMES = 5000;
const found = new Map<string, Food | string>();

/** The food with this name, or the key of the name when it is not known. */
function lookUp(name: string): Food | string {
  let result = found.get(name);
  if (result === undefined) {
    // Comparing every recipe with everything at home asks for the same names again and again.
    if (found.size >= CACHED_NAMES) found.clear();
    result = search(name) ?? nameKey(name);
    found.set(name, result);
  }
  return result;
}

function search(name: string): Food | undefined {
  const words = displayName(name).split(' ');
  for (let length = words.length; length > 0; length--) {
    const food = byKey.get(nameKey(words.slice(0, length).join('')));
    if (food) return food;
  }
  return undefined;
}

/** The food with this name; "شیر کم‌چرب" is still "شیر", but "شیر نارگیل" is a food of its own. */
export function foodOf(name: string): Food | undefined {
  const result = lookUp(name);
  return typeof result === 'string' ? undefined : result;
}

/** For names that are not in the list, by how they begin. */
const BEGINNINGS: [RegExp, FoodKind][] = [
  [/^(سبزی|میوه|کلم|سالاد|قارچ|هلو|زردآلو|گیلاس|گلابی|هندوانه|خربزه|طالبی|نارنگی|انگور|کیوی|گریپ)/, 'produce'],
  [/^(نان|کیک|شیرینی|کلوچه)/, 'bread'],
  [/^(پنیر|شیر|ماست|بستنی)/, 'dairy'],
  [/^(کنسرو|سس|ترشی|مربا|روغن|نوشابه|آبمیوه|آب معدنی|دلستر)/, 'jar'],
  [/^(ادویه|چای|پودر (?!لباس|ماشین|شست|رخت))/, 'spice'],
  [/^(آرد|لوبیا|تخمه|آجیل|چیپس|پفک)/, 'dry'],
];

/** What kind of thing has this name; many things of a home, such as soap, are 'other'. */
export function foodKind(name: string): FoodKind {
  return foodOf(name)?.kind ?? BEGINNINGS.find(([pattern]) => pattern.test(displayName(name)))?.[1] ?? 'other';
}

/** Whether two names mean the same thing in a kitchen. */
export function isSameFood(a: string, b: string): boolean {
  return lookUp(a) === lookUp(b);
}

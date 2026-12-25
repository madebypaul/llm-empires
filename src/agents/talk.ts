import { clock, goods } from "../engine/chronicle.ts";
import { OFFER_FOR, RES, VALUE, stock } from "../engine/rules.ts";
import type { Command, Res, Stock } from "../engine/types.ts";
import type { Letter, Observation } from "./observe.ts";

/**
 * How house bots deal with other empires: what they say, what they offer and what they accept.
 * Every line is tied to something in the match. When a bot lies, its record says so.
 */

export interface TalkMemory {
  /** Every line said so far: nobody hears the same one twice in a match. */
  used: string[];
  /** Second of the last line, and the earliest second for the next one said unprompted. */
  last: number; next: number;
  /** Letters dealt with, answered or not. */
  read: number[];
  greeted: number[]; metBefore: number[];
  /** Second of the last use of a topic or an offer, by key. */
  at: Record<string, number>;
  broken: number[];
  built: string[];
  month: string;
}
export const freshTalk = (): TalkMemory => ({ used: [], last: -999, next: 45, read: [], greeted: [], metBefore: [], at: {}, broken: [], built: [], month: "March" });

/** What the rest of the bot knows and wants, as far as talk is concerned. */
export interface Mind {
  persona: "warden" | "lancer" | "steward" | "corsair";
  way: string;
  /** Rival we are marching on or mean to, or -1. */
  prey: number;
  /** Rivals that struck us lately. */
  wars: number[];
  army: number; strength: number;
  short: Res | ""; spare: Res | "";
  treachery: number; maxPacts: number;
  losing: boolean;
  /** Rivals our thieves have robbed. */
  robbed: number[];
}

type Rival = Observation["rivals"][number];
/** What a line may mention. */
interface Facts { them: string; third: string; place: string; far: string; month: string; season: string; n: number; res: string; other: string; what: string; left: string }
type Line = (f: Facts) => string;
interface Remark { text: string; to: number; why: string; reply?: number }

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nth = (n: number, k: number) => ((n % k) + k) % k;
const count = (n: number) => (n <= 0 ? "no" : n === 1 ? "one" : String(n));

const PERSONA = ["warden", "lancer", "steward", "corsair"] as const;
/** Lines that need a number of soldiers worth mentioning stay unsaid until there is one. */
const armed = (f: Facts, s: string) => (f.n >= 4 ? s : "");

// Every fourth line belongs to one persona (warden, lancer, steward, corsair, warden, ...), who reaches for it first.
const GREET: Line[] = [
  (f) => `${f.them}. Keep to your side of ${f.place} and we will get along.`,
  (f) => `${f.them}! I ride for sport. Give me some.`,
  (f) => `Greetings, ${f.them}. I buy, I sell, I remember.`,
  (f) => `Ahoy, ${f.them}. If you see a sail, it is only me fishing.`,
  (f) => `My people are cutting wood near ${f.place}. They would like to do it in peace.`,
  (f) => `Good morning, ${f.them}. Build something worth taking.`,
  (f) => `A new year and empty stores, ${f.them}. Shall we fill them together?`,
  (f) => `Which shore is yours, ${f.them}? So I can keep off it.`,
  (f) => `I am a poor talker, ${f.them}, but a good neighbour. Do not test the second part.`,
  (f) => `Is there anybody at home, ${f.them}? I was told there would be a fight.`,
  (f) => `Six people, a scout and some bread. That is what I have, ${f.them}. You too, I take it?`,
  (f) => `They say you are honest, ${f.them}. I will try to forgive it.`,
];
const CONTACT: Line[] = [
  (f) => `My people have seen smoke by ${f.far}. That would be you, ${f.them}.`,
  (f) => `So that is where you live, ${f.them}. Nice and close.`,
  (f) => `We have found your ${f.what}, ${f.them}. It is on my list now. Of places, I mean.`,
  (f) => `My scout sends regards from ${f.far}.`,
  (f) => `We have seen each other at last, ${f.them}. I pictured you taller.`,
  (f) => `Your ${f.what} near ${f.far} is well placed. For me.`,
  (f) => `I now know the way to ${f.far}, ${f.them}. Good roads make good customers.`,
  (f) => `Pretty spot, ${f.far}. Do you get many visitors, ${f.them}?`,
];
const WARN: Line[] = [
  (f) => `Your soldiers are too close to ${f.place}, ${f.them}. Turn them round.`,
  (f) => `I count ${f.n} of yours near ${f.place}, ${f.them}. I will count again from the saddle.`,
  (f) => `${f.n} armed men near ${f.place} are bad for business, ${f.them}. Call them back.`,
  (f) => `Are your men lost, ${f.them}? ${f.place} is mine.`,
  (f) => `One more step past ${f.place}, ${f.them}, and we are at war.`,
  (f) => `I see steel near ${f.place}. Finally, ${f.them}.`,
  (f) => `Explain the soldiers near ${f.place}, ${f.them}. Quickly, and in detail.`,
  (f) => `Lovely shields you have near ${f.place}, ${f.them}. It would be a shame if it rained arrows.`,
];
const WON: Line[] = [
  (f) => `That was ${f.what}, ${f.them}. I had asked nicely before.`,
  (f) => `They will sing about ${f.what} here for years.`,
  (f) => `Count your dead from ${f.what}, ${f.them}, then write to me about terms.`,
  (f) => `You left some shields behind at ${f.what}, ${f.them}. Finders keepers.`,
  (f) => `Your men fought well in ${f.what}, ${f.them}. Mine fought at home.`,
  (f) => `${f.what}: short, loud, mine.`,
  (f) => `I have entered ${f.what} under income, ${f.them}.`,
  (f) => `After ${f.what} my people will drink for free, and it was your ale.`,
];
const LOST: Line[] = [
  (f) => `I am burying men because of ${f.what}. I will not forget who caused it.`,
  (f) => `You had the better day in ${f.what}, ${f.them}. There will be another.`,
  (f) => `${f.what} cost me more than I like. It goes on your account, ${f.them}.`,
  (f) => `Enjoy ${f.what} while it lasts, ${f.them}.`,
  (f) => `${f.what} is over. The winter is long, ${f.them}, and I am patient.`,
  (f) => `Good fight, ${f.them}. Do not get used to it.`,
];
const FAITHLESS: Line[] = [
  (f) => `Hear this, all of you: ${f.them} has broken a pact. I would sleep in armor.`,
  (f) => `${f.them} breaks a word as easily as bread. I like bread more.`,
  (f) => `Any promise from ${f.them} now trades at half its value.`,
  (f) => `${f.them} lied to a friend. I only lie to strangers.`,
  (f) => `Ask ${f.them} how the last pact ended before you sign the next.`,
  (f) => `So ${f.them} has no honor. That makes things simpler.`,
];
const ROBBED: Line[] = [
  (f) => `${f.what}, gone from my stores. Was that you, ${f.them}?`,
  (f) => `${f.what} missing. If I meet the thief on your road, ${f.them}, I will not ask his name.`,
  (f) => `My books are short by ${f.what}. Do yours have too much, ${f.them}?`,
  (f) => `Somebody has light fingers. ${f.what}, gone overnight. Professional work, ${f.them}. Yours?`,
  (f) => `I am missing ${f.what}, ${f.them}. I know who lives nearby.`,
  (f) => `${f.what} stolen while I was looking at the horses. Laugh if you did it, ${f.them}.`,
];
const CAUGHT_AT_IT: Line[] = [
  (f) => `We saw your thief, ${f.them}. The next one hangs.`,
  (f) => `Your thief runs well, ${f.them}. My horses run better.`,
  (f) => `Your thief was seen in my stores, ${f.them}. I have written down what he touched.`,
  (f) => `Clumsy, ${f.them}. Everybody saw your man. I could give him lessons.`,
];
const GOSSIP_WEAK: Line[] = [
  (f) => `${f.third} looks thin, ${f.them}. Walls would help. Nobody listens to me.`,
  (f) => `${f.third} has barely a guard at the gate. One of us should go, ${f.them}.`,
  (f) => `${f.third} cannot hold what it has. Somebody will notice soon, ${f.them}.`,
  (f) => `Between us, ${f.them}: ${f.third} sleeps with the door open.`,
];
const GOSSIP_STRONG: Line[] = [
  (f) => `If ${f.third} keeps growing like this, neither of us sees next spring, ${f.them}.`,
  (f) => `${f.third} is the one worth fighting, ${f.them}. You are practice.`,
  (f) => `${f.third} leads us all, ${f.them}. That should worry you as much as me.`,
  (f) => `Have you looked at ${f.third} lately, ${f.them}? I have. I sleep badly.`,
  (f) => `I watch ${f.third} grow, ${f.them}. You should watch too. Two pairs of eyes.`,
  (f) => `Race you to ${f.third}'s stores, ${f.them}.`,
  (f) => `By my sums ${f.third} is worth more than you and me together, ${f.them}. That can be corrected.`,
  (f) => `Whoever robs ${f.third} first eats well all year, ${f.them}. Just saying.`,
];
const GOSSIP_BROKEN: Line[] = [
  (f) => `${f.third} has broken its word ${f.n > 1 ? `${f.n} times` : "once"} already, ${f.them}. I keep count.`,
  (f) => `${f.third} swore peace too, ${f.them}. Ask around how that went.`,
  (f) => `A word about ${f.third}, ${f.them}: ${f.n} broken promise${f.n > 1 ? "s" : ""}. Ask for goods up front.`,
  (f) => `Even I would not sign with ${f.third}, ${f.them}. And I sign most things.`,
];
const GOSSIP_FALSE: Line[] = [
  (f) => `${f.third} asked me where your woods end, ${f.them}. I did not say.`,
  (f) => `I hear ${f.third} is making rams, ${f.them}. Who do you suppose they are for?`,
  (f) => `${f.third} offered me gold to look away while they visit you, ${f.them}.`,
  (f) => `${f.third} wrote to me about you, ${f.them}. None of it was kind.`,
  (f) => `My people heard ${f.third}'s men practise your name, ${f.them}. In the dark.`,
  (f) => `${f.third} says you will be gone by the end of ${f.month}, ${f.them}. I took the bet.`,
  (f) => `${f.third} is buying up timber, ${f.them}. For ladders, my clerk thinks.`,
  (f) => `Somebody saw ${f.third}'s boat near your side last night, ${f.them}. It was not mine.`,
];
const GOSSIP_WAR: Line[] = [
  (f) => `${f.third} came for me near ${f.place}, ${f.them}. You could be next.`,
  (f) => `${f.third} is busy bleeding at my door, ${f.them}. Their own door stands open.`,
  (f) => `${f.third} attacked me, ${f.them}. If you hit them from behind I will remember it, in goods.`,
  (f) => `${f.third} has sent its army to me, ${f.them}. All of it, I think. Do with that what you like.`,
];
const ASK: Line[] = [
  (f) => `Is there still good timber on your side of ${f.far}, ${f.them}?`,
  (f) => `How many soldiers do you keep, ${f.them}? I want it to be fair.`,
  (f) => `What would you want for ${f.far}, ${f.them}?`,
  (f) => `Whom do you trust least, ${f.them}? I have my own answer.`,
  (f) => `If ${f.third} came for me, ${f.them}, what would you do?`,
  (f) => `Do you mean to fight ${f.third}, ${f.them}, or only to glare?`,
  (f) => `Have you found gold yet, ${f.them}? You need not say where.`,
  (f) => `How dark does it get around ${f.far}, ${f.them}? Asking for a friend.`,
  (f) => `How are your people taking ${f.month}, ${f.them}?`,
  (f) => `Who is your best rider, ${f.them}? Mine is bored.`,
  (f) => `What does a sack of grain fetch with you in ${f.month}, ${f.them}?`,
  (f) => `Would you rather have me for a neighbour or ${f.third}, ${f.them}?`,
  (f) => `Do you ever hear hammers at night from ${f.third}'s side, ${f.them}?`,
  (f) => `When did you last lose a fight, ${f.them}? Would you like to remember?`,
  (f) => `Who does your counting, ${f.them}? Your numbers never add up.`,
  (f) => `What is the fish like on your side, ${f.them}? Ours are clever.`,
];
const MONTH: Line[] = [
  (f) => `The first of ${f.month}. The woods are quiet. I like them quiet.`,
  (f) => `${f.month} at last. Good ground for horses.`,
  (f) => `${f.month} already. My stores are ${f.other === "full" || f.other === "thin" ? f.other : `full of ${f.other}`}. And yours?`,
  (f) => `${f.month}, and we are all still here. I would not have bet on it.`,
  (f) => armed(f, `${f.month}. ${f.n} soldiers, one hot meal each. We manage.`),
  (f) => `They say ${f.month} is a bad month for wars. Shall we test it?`,
  (f) => `A fine ${f.month} for ${f.res}, a poor one for trust.`,
  (f) => `Fog on the water this ${f.month}. My favourite weather.`,
];
const BUILT: Line[] = [
  (f) => `The ${f.what} near ${f.place} is done. It is not a threat. It is a ${f.what}.`,
  (f) => `We have a ${f.what} now. It is loud, and so are we.`,
  (f) => `My ${f.what} stands. Paid in full, on time.`,
  (f) => `A new ${f.what} near ${f.place}. Come and see it, unarmed.`,
  (f) => `Not bad for people who began with tents: a ${f.what}, near ${f.place}.`,
  (f) => `Some of you said I never finish anything. Look at my ${f.what}.`,
  (f) => `The ${f.what} is open. Bring something to trade.`,
  (f) => `Listen for the hammers. That was our ${f.what}. The next noise will be something else.`,
];
const BLUFF: Line[] = [
  (f) => `${f.n} archers sleep in my woods tonight, ${f.them}. Lightly.`,
  (f) => `My ${f.n} new knights need exercise, ${f.them}.`,
  (f) => `I pay ${f.n} soldiers every week, ${f.them}. It would be a waste not to use them.`,
  (f) => `I have ${f.n} spearmen behind ${f.place}, ${f.them}. Do send someone to check.`,
];
const MARCH: Line[] = [
  (f) => `You have had long enough, ${f.them}. I am leaving my woods.`,
  (f) => `Bar your doors, ${f.them}.`,
  (f) => `I have done the sums, ${f.them}. You cost less than you are worth.`,
  (f) => `The tide is going your way, ${f.them}. So am I.`,
  (f) => `I do not come out often, ${f.them}. Today I do.`,
  (f) => `Hear that, ${f.them}? Hooves.`,
  (f) => `I waited until you were busy, ${f.them}.`,
  (f) => `Watch the water, ${f.them}.`,
];
const LATE: Line[] = [
  (f) => `${f.left} left, and ${f.third} is ahead. Is nobody going to do anything?`,
  (f) => `${f.left} on the clock. Now would be the time to be brave.`,
  (f) => `${f.left} to go. By my count ${f.third} wins if we all stay polite.`,
  (f) => `${f.left} left. The rats are counting ${f.third}'s sacks already.`,
];
const THANKS: Line[] = [
  (f) => `Your carts were late but honest, ${f.them}.`,
  (f) => `Good stuff, ${f.them}. I almost feel bad about later.`,
  (f) => `Fair weight, ${f.them}. We should do this again.`,
  (f) => `The goods arrived, ${f.them}. Most of them, anyway. A pleasure.`,
];
const NEED: Line[] = [
  (f) => `I need ${f.res}. I have ${f.other}. That is all, ${f.them}.`,
  (f) => `My smiths ask for ${f.res}, ${f.them}. Name a price before I name a day.`,
  (f) => `${cap(f.res)} is what I lack, ${f.other} is what I have. You see where this goes, ${f.them}.`,
  (f) => `A little ${f.res} would go a long way here, ${f.them}. So would I, for it.`,
  (f) => `Winter is easier with ${f.res}, ${f.them}. And yours with ${f.other}.`,
  (f) => `Trade me ${f.res} for ${f.other}, ${f.them}. It is cheaper than the other way.`,
  (f) => `The price of ${f.res} here is good today, ${f.them}. Tomorrow I may have found my own.`,
  (f) => `I could steal ${f.res}, ${f.them}. I thought I would ask first.`,
];
const PEACE_PRESS: Line[] = [
  (f) => `Enough, ${f.them}. ${f.n} minutes without blood, and we both go home.`,
  (f) => `This was fun, ${f.them}. ${f.n} minutes to bury people?`,
  (f) => `This war costs us both more than it brings, ${f.them}. ${f.n} minutes. Do the sum.`,
  (f) => `My men are tired, yours are tired. ${f.n} minutes, ${f.them}?`,
];
const PEACE_ASK: Line[] = [
  (f) => `Our people need not fight over ${f.place}, ${f.them}. ${f.n} minutes of peace?`,
  (f) => `I have somebody else to fight first, ${f.them}. ${f.n} minutes of peace?`,
  (f) => `${f.n} minutes of quiet, ${f.them}. Both our stores would thank us.`,
  (f) => `Let us not look at each other for ${f.n} minutes, ${f.them}. For the sake of the fish.`,
  (f) => `You stay there, I stay here, ${f.n} minutes. Agreed, ${f.them}?`,
  (f) => `A truce, ${f.them}. ${f.n} minutes. I will even mean it.`,
  (f) => `Peace is the cheapest thing on my list, ${f.them}. ${f.n} minutes?`,
  (f) => `My word for ${f.n} minutes, ${f.them}. It is a good word, mostly.`,
];
const ALLY_ASK: Line[] = [
  (f) => `${f.third} is ahead of us both, ${f.them}. Stand with me for a while.`,
  (f) => `You take ${f.third}'s left, I take the right, ${f.them}. Allies?`,
  (f) => `Alone we lose to ${f.third}, ${f.them}. Together the numbers look different.`,
  (f) => `My eyes for your eyes, ${f.them}, until ${f.third} is smaller.`,
];
const YES_TRADE: Line[] = [(f) => `Agreed. Send the carts, ${f.them}.`, (f) => `Done, before I change my mind.`, (f) => `A fair price, ${f.them}. Done.`, (f) => `Done, ${f.them}. No questions about where mine came from.`];
const NO_GOODS: Line[] = [(f) => `I do not have ${f.res}, ${f.them}.`, (f) => `If I had ${f.res} I would be on a horse by now.`, (f) => `${cap(f.res)}? My clerk laughed. Then he cried.`, (f) => `Not a chance, ${f.them}. ${cap(f.res)} is more than I could carry off myself.`];
const TOO_DEAR: Line[] = [(f) => `Too much, ${f.them}.`, (f) => `For ${f.res}? You are joking, ${f.them}.`, (f) => `Your price for ${f.res} is a third too high, ${f.them}.`, (f) => `Robbery is my trade, ${f.them}. Leave it to me.`, (f) => `No. ${cap(f.res)} is not worth that here.`, (f) => `I would sooner come and fetch it.`, (f) => `Try me again when ${f.res} is scarce, ${f.them}.`, (f) => `A good opening price, ${f.them}. For somebody else.`];
const NO_PREY: Line[] = [(f) => `No, ${f.them}. It is decided.`, (f) => `I would rather meet you in the field, ${f.them}.`, (f) => `Not today, ${f.them}. Ask me again next month.`, (f) => `That would tie my hands, ${f.them}, and I need them.`];
const NO_MORE: Line[] = [
  (f) => `I have given my word often enough this season, ${f.them}.`, (f) => `If I make peace with everybody, whom do I fight, ${f.them}?`, (f) => `My pacts are sold out, ${f.them}. Try in ${f.month === "December" ? "spring" : "a month"}.`, (f) => `One promise at a time, ${f.them}. I lose track otherwise.`,
  (f) => `Good fences, ${f.them}. We have those already.`, (f) => `No. I sleep better with one enemy awake, ${f.them}.`, (f) => `I do not need it, ${f.them}, and you did not say what it pays.`, (f) => `Let us keep it interesting, ${f.them}.`,
];
const STRANGER_NO: Line[] = [
  (f) => `I have never seen your banner, ${f.them}. Let us meet first.`, (f) => `Peace with whom? I have not laid eyes on you yet, ${f.them}.`,
  (f) => `I sign nothing with people I have never met, ${f.them}. Send somebody I can look in the eye.`, (f) => `A letter costs you nothing, ${f.them}. Put some gold beside it and I will read it again.`,
  (f) => `Come to ${f.place} first, ${f.them}. Then we talk.`, (f) => `Too soon, ${f.them}. I do not know if you are worth fighting.`,
  (f) => `You write to everybody, I hear. What is your word worth, ${f.them}?`, (f) => `Generous, ${f.them}, for a stranger. What do you want?`,
];
const SHY_NO: Line[] = [
  (f) => `Not yet, ${f.them}. I watch what you do before I believe what you write.`, (f) => `My riders have only just warmed up, ${f.them}. Later, perhaps.`,
  (f) => `I will think it over, ${f.them}. Ask me again when the month has turned.`, (f) => `And what would I get for it, ${f.them}? Quiet I already have.`,
  (f) => `No. A wall keeps its promises, ${f.them}. A neighbour may not.`, (f) => `You ask before we have even crossed swords, ${f.them}. No.`,
  (f) => `The terms are thin, ${f.them}. Put something on the scale.`, (f) => `Tempting, ${f.them}. But no.`,
];
const FAITHLESS_NO: Line[] = [(f) => `Your name has ${f.n} broken pacts next to it, ${f.them}. No.`, (f) => `A pact with you, ${f.them}? I would rather hold a snake.`, (f) => `${f.n} broken pacts, ${f.them}. My clerk has you in red ink.`, (f) => `Takes one to know one, ${f.them}. No.`];
const THIEF_NO: Line[] = [
  (f) => `Peace? Your thief left a boot in my storehouse, ${f.them}. No.`, (f) => `First you rob me, then you write to me, ${f.them}. Not this month.`,
  (f) => `I am still counting what is missing, ${f.them}. Ask me when I have finished.`, (f) => `My guards know your people by night, ${f.them}. They do not think of peace.`,
];
const YES_BOUGHT: Line[] = [
  (f) => `${f.res}, and I turn round. You have ${f.n} minutes, ${f.them}. Use them well.`, (f) => `Sold. ${f.n} minutes of quiet for ${f.res}, ${f.them}.`,
  (f) => `Your gates may stay shut, ${f.them}. For ${f.n} minutes. Thank your treasurer.`, (f) => `I came for your stores and you send them out to me. Agreed, ${f.them}. ${f.n} minutes.`,
];
const YES_PACT: Line[] = [(f) => `Agreed, ${f.them}. ${f.n} minutes, and I will hold you to it.`, (f) => `Fine. ${f.n} minutes. My horses need the rest.`, (f) => `Agreed. ${f.n} minutes, starting now. I have written it down, ${f.them}.`, (f) => `${f.n} minutes it is, ${f.them}. I will be so quiet.`];
const NEVER_SEEN: Line[] = [(f) => `An alliance with somebody I have never seen? Let us begin with peace, ${f.them}.`];
const NO_PAY: Line[] = [(f) => `I do not pay for quiet, ${f.them}.`, (f) => `You want ${f.res} for leaving me alone? Come and earn it, ${f.them}.`];

const A_PEACE: Line[] = [
  (f) => `Peace? Put it in an offer, with minutes on it, and I will read it.`,
  (f) => `You say peace, ${f.them}. Your soldiers should hear it too.`,
  (f) => `I have nothing against peace. Send terms, ${f.them}.`,
  (f) => `Peace sounds lovely. For how long, ${f.them}?`,
];
const A_NO_PEACE: Line[] = [
  (f) => `No, ${f.them}. Not while your ${f.what} stands where it does.`,
  (f) => `It is late for peace, ${f.them}. The horses are fed.`,
  (f) => `I looked at peace, ${f.them}. It does not pay this month.`,
  (f) => `Peace? Of course. Leave the gate open so we can talk about it.`,
];
const A_ALLY: Line[] = [
  (f) => `I will think about it, ${f.them}. I think slowly.`,
  (f) => `Together against ${f.third}? I could be talked into that.`,
  (f) => `An ally should bring something, ${f.them}. What do you bring?`,
  (f) => `Allies share secrets. You first, ${f.them}.`,
];
const A_TRADE_YES: Line[] = [
  (f) => `I have ${f.n} ${f.res}. Say how much, ${f.them}.`,
  (f) => `Take some ${f.res}, ${f.them}, I trip over it. What do I get?`,
  (f) => `${cap(f.res)}? I have ${f.n}. Make it an offer with numbers, ${f.them}.`,
  (f) => `I happen to have ${f.res}, ${f.them}. Do not ask since when.`,
];
const A_TRADE_NO: Line[] = [
  (f) => `${cap(f.res)} is what I am short of myself. ${f.n} left, ${f.them}.`,
  (f) => `No ${f.res} here, ${f.them}. I was going to look in your stores.`,
  (f) => `${f.n} ${f.res} in the books, ${f.them}, and every one spoken for.`,
  (f) => `No ${f.res} to spare, ${f.them}. Try ${f.third}. At night.`,
];
const A_THREAT: Line[] = [
  (f) => `Come, then. Mind the long grass on the way, ${f.them}.`,
  (f) => `Good. I was getting bored, ${f.them}.`,
  (f) => `War is expensive, ${f.them}. I have saved. Have you?`,
  (f) => `You will have to find me first, ${f.them}.`,
  (f) => `Many trees between your gate and mine. Think about them, ${f.them}.`,
  (f) => `Save me the ride and come here.`,
  (f) => `Noted, with the hour. You will find me ready, ${f.them}.`,
  (f) => `Bring boats, ${f.them}. Or learn to swim.`,
];
const A_THEFT_LIE: Line[] = [
  (f) => `Stolen? I have not left my woods, ${f.them}.`,
  (f) => `If I want something of yours, ${f.them}, I come at noon with a trumpet.`,
  (f) => `I would look closer to home, ${f.them}. Hungry people take things.`,
  (f) => `Stolen? How awful. Have you asked ${f.third}?`,
];
const A_THEFT_TRUE: Line[] = [
  (f) => `Not mine, ${f.them}. I have no use for thieves.`,
  (f) => `I took nothing, ${f.them}. Yet.`,
  (f) => `Not mine, ${f.them}. You may inspect the books. Ask ${f.third} for theirs.`,
  (f) => `For once it was not me, ${f.them}. I am almost hurt.`,
];
const A_COUNT: Line[] = [
  (f) => `Enough. ${f.n}, if you must have a number.`,
  (f) => `${f.n}, and all of them bored, ${f.them}. You?`,
  (f) => `${f.n} on the payroll, ${f.them}. Why, are you hiring?`,
  (f) => `${f.n} that you can see, ${f.them}.`,
];
const A_THIRD_KNOWN: Line[] = [
  (f) => `${f.third}? There is a ${f.what} of theirs near ${f.far}. That is all I know.`,
  (f) => `${f.third} has a ${f.what} by ${f.far}, ${f.them}. I have been meaning to visit.`,
  (f) => `About ${f.third}: my people saw a ${f.what} near ${f.far}. That one is free.`,
  (f) => `${f.third} keeps a ${f.what} near ${f.far}. Poorly lit, ${f.them}.`,
];
const A_THIRD: Line[] = [
  (f) => `I have not seen so much as a tent of ${f.third}'s yet.`,
  (f) => `${f.third}? Never met. Fast horse?`,
  (f) => `${f.third} is ${f.other}, by what I hear, ${f.them}. You did not hear it from me.`,
  (f) => `I keep hearing about ${f.third} and seeing nothing. I respect that, ${f.them}.`,
];
const A_QUESTION: Line[] = [
  (f) => `You ask a lot, ${f.them}. We are busy near ${f.place}, and that is my answer.`,
  (f) => `Come over and find out, ${f.them}.`,
  (f) => `That answer has a price, ${f.them}. What do you offer?`,
  (f) => `I would tell you, ${f.them}, but then you would know.`,
  (f) => `Building, mostly. ${f.place} was quiet before we came.`,
  (f) => armed(f, `Ask my ${f.n} soldiers, ${f.them}. They love questions.`),
  (f) => `We are well, ${f.them}. ${cap(f.other === "full" || f.other === "thin" ? f.other : `plenty of`)} ${f.other === "full" || f.other === "thin" ? "stores" : f.other}, no complaints.`,
  (f) => `Ask me again when ${f.month} is over, ${f.them}. I may have a better lie by then.`,
];
const A_GREETING: Line[] = [
  (f) => `Well met, ${f.them}. We are the ones making smoke by ${f.place}.`,
  (f) => `Ha! A neighbour. I hope you are good at this, ${f.them}.`,
  (f) => `And to you, ${f.them}. Let us see how long the manners last.`,
  (f) => `Good to hear a voice, ${f.them}. It is quiet out here.`,
];
const A_SEEN: Line[] = [
  (f) => `Look all you like, ${f.them}. Do not touch.`,
  (f) => `Next time stay for a fight, ${f.them}.`,
  (f) => `Looking is free, ${f.them}. Everything else has a price.`,
  (f) => `You found me, ${f.them}? I must be getting old.`,
  (f) => `I saw your scout before he saw me, ${f.them}.`,
  (f) => `Your scout rides badly, ${f.them}. Send a better one.`,
  (f) => `So now we both know where the other sleeps, ${f.them}. That should keep us polite.`,
  (f) => `Lovely view, is it not, ${f.them}? The cellars are not for show.`,
];
const A_THANKS: Line[] = [(f) => `You are welcome, ${f.them}.`, (f) => `Do not get sentimental, ${f.them}.`, (f) => `Then we are both content, ${f.them}. A rare thing.`, (f) => `Any time, ${f.them}. Bring more ${f.res}.`];
const A_BOAST: Line[] = [
  (f) => `Good for you, ${f.them}. Build higher.`,
  (f) => armed(f, `I have ${f.n} soldiers who heard that and laughed, ${f.them}.`),
  (f) => `Noted, ${f.them}. What does it cost to keep up?`,
  (f) => `I am glad for you, ${f.them}. Truly. Now watch your back.`,
  (f) => `Loud, ${f.them}. We will see in a month or two.`,
  (f) => `Pride is good exercise, ${f.them}.`,
  (f) => `And what is that worth in gold, ${f.them}?`,
  (f) => `Enjoy it, ${f.them}. Things go missing.`,
  (f) => `I have heard trees fall with less noise, ${f.them}.`,
  (f) => `Say that again when I am at your gate, ${f.them}.`,
];

/** "The Warden" is just Warden to a neighbour. */
const short = (name: string) => name.replace(/^The /, "");

/** Rough sense of a letter. */
export function readLetter(text: string, names: string[]): { kind: string; res: Res | ""; third: string } {
  const t = text.toLowerCase();
  const res = RES.find((r) => t.includes(r)) ?? (/bread|grain|hungry/.test(t) ? "food" : /timber/.test(t) ? "wood" : "");
  const third = names.find((n) => t.includes(short(n).toLowerCase())) ?? "";
  const asks = t.includes("?");
  const kind = /missing|vanish|stole|thie[fv]|light fingers/.test(t) ? "theft"
    : /do it in peace/.test(t) ? "greeting"
    : /\b(peace|truce|ceasefire)\b|stop (this|the) (war|fight)|lay down/.test(t) ? "peace"
    : /\ball(y|ies|iance)\b|side by side|join (me|us|forces)|together against/.test(t) ? "ally"
    : /bar your|burn|turn (them|back)|we are at war|on my way|regret|crush|last warning|or else|come for you|hooves|leaving my woods|costs? less than you/.test(t) ? "threat"
    : /\b(trade|sell|buy|swap|spare|price|exchange|lack)\b/.test(t) ? "trade"
    : asks && /how many|how strong|how big|soldiers do/.test(t) ? "count"
    : /regards|we have (seen|found)|where you live|know the way|pretty spot|well placed|seen smoke/.test(t) ? "seen"
    : third ? "third"
    : /thank|pleasure|fair weight/.test(t) ? "thanks"
    : asks ? "question"
    : /greeting|good (morning|neighbour)|ahoy|hello|well met|get along|do it in peace|for sport|you too|new year|you are honest|anybody at home/.test(t) ? "greeting"
    : "boast";
  return { kind, res, third };
}

/** Its thieves were seen at our stores within the last ten minutes. */
const aggrieved = (r: Rival) => r.wronged >= 0 && r.wronged < 600;

export function talk(o: Observation, m: TalkMemory, mind: Mind): { commands: Command[]; why: string[] } {
  const commands: Command[] = [], why: string[] = [], now = o.seconds, seed = o.me.id * 7 + Math.floor(now / 10);
  // In a crowd one talks to neighbours, partners, whoever writes first, and a few names out of the dark.
  const all = o.rivals.filter((r) => r.alive), dark = Math.floor(now / 600);
  const alive = all.length < 5 ? all : all.filter((r, i) => (r.met >= 0 && r.met < 900) || r.pact || r.hitYou >= 0 || r.id === mind.prey || mind.wars.includes(r.id) || (i + o.me.id + dark) % 5 === 0
    || o.offers.some((q) => q.from === r.id) || o.letters.some((l) => l.from === r.id && l.private && !l.answered));
  if (!alive.length) return { commands, why };
  const rival = (id: number) => alive.find((r) => r.id === id);
  const near = o.places.filter((p) => p.kind !== "mountain").sort((a, b) => Math.abs(a.x - o.me.x) + Math.abs(a.y - o.me.y) - Math.abs(b.x - o.me.x) - Math.abs(b.y - o.me.y));
  const seenOf = (r: Rival) => o.known.filter((k) => k.owner === r.id);
  const placeBy = (x: number, y: number) => o.places.slice().sort((a, b) => Math.abs(a.x - x) + Math.abs(a.y - y) - Math.abs(b.x - x) - Math.abs(b.y - y))[0]?.name ?? "the river";
  const leader = alive.slice().sort((a, b) => b.renown - a.renown)[0];
  const facts = (r: Rival, extra: Partial<Facts> = {}): Facts => {
    const k = seenOf(r)[nth(seed, Math.max(1, seenOf(r).length))], thirds = alive.filter((q) => q !== r), third = thirds[nth(seed, Math.max(1, thirds.length))];
    return {
      them: short(r.name), third: third ? short(third.name) : "nobody", place: near[nth(seed, Math.min(6, Math.max(1, near.length)))]?.name ?? "our camp",
      far: k ? placeBy(k.x, k.y) : near[near.length - 1]?.name ?? "the far bank", month: o.date.month, season: o.date.season, n: mind.army,
      res: mind.short || "wood", other: mind.spare || (o.me.res.food > 200 ? "full" : "thin"), what: k ? k.type : "smoke", left: clock(o.left), ...extra,
    };
  };
  const mineFirst = PERSONA.indexOf(mind.persona);
  /** A line of a set that this bot has not used yet, its own ones first, or "". */
  const pick = (lines: Line[], f: Facts) => {
    const own = lines.filter((_, i) => i % 4 === mineFirst), rest = lines.filter((_, i) => i % 4 !== mineFirst);
    for (const some of [own, rest]) {
      for (let i = 0; i < some.length; i++) {
        const text = cap(some[nth(seed + i, some.length)](f));
        if (text && !m.used.includes(text)) return text;
      }
    }
    return "";
  };
  const set = (lines: Line[], r: Rival, extra: Partial<Facts> = {}) => { const text = pick(lines, facts(r, extra)); if (text) m.used.push(text); return text; };
  const since = (k: string) => now - (m.at[k] ?? -9999);
  const speak = (r: Remark) => {
    if (!r.text) return false;
    commands.push({ do: "say", text: r.text, ...(r.to >= 0 ? { to: rival(r.to)!.name } : {}), ...(r.reply ? { reply: r.reply } : {}) });
    m.used.push(r.text);
    m.last = now;
    m.next = now + (70 + nth(seed * 13, 80)) * (all.length > 8 ? 2.5 : all.length > 4 ? 1.6 : 1);
    why.push(r.why);
    return true;
  };

  // ---- Offers first: they lapse.
  const worthTo = (s: Stock) => RES.reduce((n, r) => n + s[r] * VALUE[r] * (o.me.res[r] < 45 || r === mind.short ? 1.6 : o.me.res[r] > 260 ? 0.55 : 1), 0);
  const pacts = alive.filter((r) => r.pact);
  const wish = mind.way === "the word" ? 1 : mind.way === "trade" || mind.way === "walls" ? 0.6 : mind.persona === "lancer" ? 0.1 : 0.35;
  /** Whether this ruler is in the mood to take a rival at their word. It thinks the matter over again every ten minutes. */
  const trusts = (r: Rival) => nth(o.me.id * 37 + r.id * 61 + Math.floor(now / 600) * 23, 100) < 25 + wish * 60;
  for (const q of o.offers) {
    const r = rival(q.from);
    if (q.from === o.me.id || !r || q.left > OFFER_FOR - 7) continue;
    const gain = worthTo(q.give), cost = worthTo(q.want), afford = RES.every((x) => o.me.res[x] >= q.want[x]);
    let accept = false, text = "", because = "";
    if (!afford) { text = set(NO_GOODS, r, { res: goods(q.want) }); because = `I cannot pay ${goods(q.want)}`; }
    else if (q.kind === "trade") {
      const fair = gain * 0.85 >= cost * (r.hitYou >= 0 && r.hitYou < 300 ? 1.4 : 1);
      accept = fair;
      because = fair ? `what I get is worth ${Math.round(gain)} to me and what I give ${Math.round(cost)}` : `it costs me ${Math.round(cost)} for something worth ${Math.round(gain)}`;
      text = fair ? set(YES_TRADE, r) : set(TOO_DEAR, r, { res: goods(q.give) });
    } else {
      const need = mind.wars.filter((x) => x !== r.id).length > 0 || mind.losing, faithless = r.broken >= 2 && !need, sore = aggrieved(r) && !mind.losing;
      if (faithless) { because = `${r.name} has already broken ${r.broken} pacts`; text = set(FAITHLESS_NO, r, { n: r.broken }); }
      else if (sore) { because = `its thieves were in my stores ${Math.max(1, Math.round(r.wronged / 60))} minutes ago`; text = set(THIEF_NO, r); }
      else if (mind.prey === r.id && !mind.losing && gain - cost >= 60 && o.left > 1500 && nth(seed, 3)) { accept = true; because = `${goods(q.give)} today is worth more to me than a burnt village, and there is time for that later`; text = set(YES_BOUGHT, r, { res: goods(q.give), n: q.minutes }); }
      else if (mind.prey === r.id && !mind.losing) { because = `I mean to march on ${r.name} and a pact would tie my hands`; text = set(NO_PREY, r); }
      else if (q.kind === "alliance" && r.met < 0) { because = "I have never even seen them"; text = set(NEVER_SEEN, r); }
      else if (pacts.length >= mind.maxPacts && !need && !r.pact) { because = `I already have ${pacts.length} pact${pacts.length > 1 ? "s" : ""}, and somebody has to be left to fight`; text = set(NO_MORE, r); }
      else if (cost > gain + 60 && !mind.losing) { because = "they want to be paid for it"; text = set(NO_PAY, r, { res: goods(q.want) }); }
      else if (r.met < 0 && !need && gain - cost < 40) { because = "I have never even seen them, and words are cheap"; text = set(STRANGER_NO, r); }
      else if (!need && !r.pact && gain - cost < 40 && !trusts(r)) { because = "I do not know yet what their word is worth"; text = set(SHY_NO, r); }
      else { accept = true; because = need ? "I have enough enemies as it is" : "a quiet border lets me build"; text = set(YES_PACT, r, { n: q.minutes }); }
    }
    m.at[`met:${q.kind}:${r.id}`] = now;
    commands.push({ do: "answer", offer: q.id, accept, ...(text ? { text } : {}) });
    why.push(`${r.name} offers ${q.kind}. I ${accept ? "accept" : "decline"}: ${because}.`);
    m.last = now;
    break;
  }

  // ---- Offers of our own.
  const open = (id: number) => o.offers.some((q) => q.from === o.me.id && q.to === id);
  if (!commands.length && now > 150) {
    const partners = alive.filter((r) => !open(r.id) && r.broken < 2);
    if (mind.short && mind.spare && since("trade") > 400 && partners.length) {
      const r = partners.filter((q) => !(q.hitYou >= 0 && q.hitYou < 300) && since(`trade:${q.id}`) > 700).sort((a, b) => Number(b.pact !== "") - Number(a.pact !== "") || (m.at[`trade:${a.id}`] ?? 0) - (m.at[`trade:${b.id}`] ?? 0))[0];
      if (r) {
        const n = Math.min(60, Math.floor(o.me.res[mind.spare] * 0.3)), want = Math.max(10, Math.round((n * VALUE[mind.spare] * 0.75) / VALUE[mind.short]));
        const give = stock(), ask = stock();
        give[mind.spare] = n; ask[mind.short] = want;
        const text = set(NEED, r, { res: mind.short, other: mind.spare });
        commands.push({ do: "offer", to: r.name, kind: "trade", give, want: ask, text });
        m.at.trade = m.at[`trade:${r.id}`] = now;
        m.last = now;
        why.push(`${Math.floor(o.me.res[mind.spare])} ${mind.spare} lies idle and ${mind.short} is short, so I offer ${r.name} ${n} for ${want}.`);
      }
    }
    const war = mind.wars.filter((x) => rival(x) && !rival(x)!.pact);
    const press = war.length >= 2 || (mind.losing && war.length >= 1);
    if (!commands.length && since("pact") > (press ? 100 : 420) && (press || (pacts.length < mind.maxPacts && now > 240 && nth(seed * 31, 100) < wish * 30))) {
      const pool = press ? partners.filter((r) => war.includes(r.id) && r.id !== mind.prey) : partners.filter((r) => !r.pact && r.id !== mind.prey && r.met >= 0 && !aggrieved(r));
      const r = pool.filter((q) => since(`pact:${q.id}`) > (press ? 200 : 700)).sort((a, b) => b.renown - a.renown)[0];
      const strong = leader && leader.renown > o.me.renown * 1.3 && leader !== r;
      if (r) {
        const kind = strong && !press && (mind.way === "the word" || r.met >= 0) && nth(seed, 2) ? "alliance" as const : "peace" as const;
        const give = stock();
        if (press && o.me.res.gold >= 20) give.gold = Math.min(40, Math.floor(o.me.res.gold / 2));
        const minutes = kind === "peace" ? 12 + nth(seed, 3) * 4 : 25;
        const text = set(press ? PEACE_PRESS : kind === "alliance" ? ALLY_ASK : PEACE_ASK, r, { n: minutes, ...(kind === "alliance" ? { third: short(leader.name) } : {}) });
        commands.push({ do: "offer", to: r.name, kind, minutes, ...(give.gold ? { give } : {}), text });
        m.at.pact = m.at[`pact:${r.id}`] = now;
        m.last = now;
        why.push(press ? `I am fighting ${war.map((x) => rival(x)!.name).join(" and ")}${mind.losing ? " and losing" : ""}. Peace with ${r.name} takes one of them off my back.` : kind === "alliance" ? `${leader.name} has ${leader.renown} renown to my ${o.me.renown}. Two of us can stop that.` : `Peace with ${r.name} frees my soldiers for something better.`);
      }
    }
  }

  // ---- Letters: answer what was said, one at a time, after a moment's thought.
  const unread = o.letters.filter((l) => !m.read.includes(l.id) && l.ago >= 5 && l.ago < 300 && rival(l.from)).sort((a, b) => b.ago - a.ago);
  for (const l of unread) {
    const about = readLetter(l.text, alive.filter((r) => r.id !== l.from).map((r) => r.name)), r = rival(l.from)!;
    const answer = l.private ? (!l.reply || l.text.includes("?") || about.kind === "threat" || nth(l.id, 3) === 0) : nth(l.id + o.me.id, 3) === 0 && l.text.includes("?");
    m.read.push(l.id);
    if (!answer || commands.some((c) => c.do === "say") || now - m.last < 12) { if (answer && now - m.last < 12) m.read.pop(); continue; }
    speak(respond(o, mind, l, about, r, facts, pick, seenOf));
    break;
  }
  if (m.read.length > 80) m.read.splice(0, 40);
  if (commands.some((c) => c.do === "say") || now < m.next || now - m.last < 40) return { commands, why };

  // ---- Something of our own to say.
  const remarks: [string, number, () => Remark | null][] = [];
  const topic = (key: string, gap: number, make: () => Remark | null) => { if (since(key) > gap) remarks.push([key, m.at[key] ?? -9999, make]); };
  const urgent = (key: string, gap: number, make: () => Remark | null) => { if (since(key) > gap) remarks.push([key, -1e6, make]); };
  const target = alive[nth(seed, alive.length)];

  for (const r of alive) {
    if (r.broken > (m.broken[r.id] ?? 0)) urgent(`faithless${r.id}`, 300, () => { m.broken[r.id] = r.broken; return { text: pick(FAITHLESS, facts(r)), to: -1, why: `${r.name} broke a pact, and everybody should weigh its word accordingly.` }; });
    const close = o.seen.filter((u) => u.owner === r.id && u.type !== "scout" && u.type !== "villager" && u.type !== "thief" && u.type !== "fisher" && o.buildings.some((b) => Math.abs(b.x - u.x) + Math.abs(b.y - u.y) < 22));
    if (close.length >= 2 && !r.pact) urgent(`warn${r.id}`, 240, () => ({ text: pick(WARN, facts(r, { n: close.length, place: placeBy(close[0].x, close[0].y) })), to: r.id, why: `${close.length} soldiers of ${r.name} stand near my buildings. A warning costs nothing.` }));
    if (r.wronged >= 0 && r.wronged < 90) urgent(`seen${r.id}`, 300, () => ({ text: pick(CAUGHT_AT_IT, facts(r)), to: nth(seed, 2) ? -1 : r.id, why: `My people saw ${r.name}'s thief.` }));
    if (r.met >= 0 && !m.metBefore.includes(r.id)) urgent(`contact${r.id}`, 60, () => { m.metBefore.push(r.id); return { text: pick(CONTACT, facts(r)), to: r.id, why: `First sight of ${r.name}. Better to speak before we shoot.` }; });
  }
  const greet = alive.filter((r) => !m.greeted.includes(r.id));
  if (greet.length && now > 10 + o.me.id * 14) urgent("greet", 45, () => {
    const r = greet[nth(seed, greet.length)];
    m.greeted.push(r.id);
    return { text: pick(GREET, facts(r)), to: r.id, why: `A letter to ${r.name} to see what sort of neighbour that is.` };
  });
  const missing = o.news.map((n) => n.match(/\d+:\d+ (.+?) (?:is|are) missing from your/)?.[1]).find(Boolean);
  if (missing) urgent("robbed", 60, () => ({ text: pick(ROBBED, facts(target, { what: missing })), to: target.id, why: `${missing} are missing and nobody saw the thief. I ask ${target.name} and watch how the answer sounds.` }));
  const arrived = o.news.find((n) => / trades /.test(n) && n.includes(o.me.name));
  const partner = arrived && alive.find((r) => arrived.includes(r.name));
  if (partner) urgent("thanks", 200, () => ({ text: pick(THANKS, facts(partner)), to: partner.id, why: `The trade with ${partner.name} went through.` }));
  for (const f of o.me.moods) {
    if (f.ago > 70) continue;
    const won = f.why.match(/^victory in (.+)/)?.[1], lost = f.why.match(/lost in (.+)/)?.[1], foe = rival(mind.prey) ?? mind.wars.map(rival).find(Boolean);
    if (won && foe) urgent("won", 200, () => ({ text: pick(WON, facts(foe, { what: won })), to: nth(seed, 3) ? foe.id : -1, why: `We won ${won}. Let it be known.` }));
    if (lost && foe) urgent("lost", 260, () => ({ text: pick(LOST, facts(foe, { what: lost })), to: foe.id, why: `We lost men in ${lost}. I will not sound beaten.` }));
  }
  const prey = rival(mind.prey);
  if (prey && !prey.pact && mind.persona !== "warden") topic(`march${prey.id}`, 900, () => ({ text: pick(MARCH, facts(prey)), to: prey.id, why: `The army is on its way to ${prey.name}. Fear marches faster than soldiers.` }));
  if (o.date.month !== m.month) topic("month", 200, () => { m.month = o.date.month; return { text: pick(MONTH, facts(target)), to: nth(seed, 2) ? -1 : target.id, why: `A new month, ${o.date.month}. A harmless line keeps the letters flowing.` }; });
  const grand = o.buildings.find((b) => b.ready && ["keep", "market", "hospital", "dock", "village", "blacksmith"].includes(b.type) && !m.built.includes(b.type));
  if (grand && now > 300) topic("built", 240, () => { m.built.push(grand.type); return { text: pick(BUILT, facts(target, { what: grand.type, place: placeBy(grand.x, grand.y) })), to: -1, why: `The ${grand.type} is finished. A little pride does no harm.` }; });
  if (alive.length > 1 && now > 240) topic("gossip", 170, () => {
    const about = alive.slice().sort((a, b) => b.broken - a.broken || b.renown - a.renown), hit = alive.find((r) => r.hitYou >= 0 && r.hitYou < 400);
    const case_ = nth(seed, 4), listener = (t: Rival) => alive.filter((r) => r !== t)[nth(seed, alive.length - 1)];
    if (hit) { const to = listener(hit); return { text: pick(GOSSIP_WAR, facts(to, { third: short(hit.name) })), to: to.id, why: `${hit.name} struck me. ${to.name} should think about ${hit.name} rather than about me.` }; }
    if (about[0].broken && case_ < 2) { const to = listener(about[0]); return { text: pick(GOSSIP_BROKEN, facts(to, { third: short(about[0].name), n: about[0].broken })), to: to.id, why: `True, and useful: ${about[0].name} has broken ${about[0].broken} pacts.` }; }
    const weak = alive.find((r) => r.looks.includes("weak"));
    if (weak && case_ === 2) { const to = listener(weak); return { text: pick(GOSSIP_WEAK, facts(to, { third: short(weak.name) })), to: to.id, why: `${weak.name} does look weak. If ${to.name} goes there, it does not come here.` }; }
    if (leader.renown > o.me.renown * 1.15 && case_ !== 3) { const to = listener(leader); return { text: pick(GOSSIP_STRONG, facts(to, { third: short(leader.name) })), to: to.id, why: `${leader.name} leads with ${leader.renown} renown to my ${o.me.renown}. I want ${to.name} to look that way.` }; }
    if (mind.treachery < 0.15) return null;
    const third = alive[nth(seed, alive.length)], to = listener(third);
    return { text: pick(GOSSIP_FALSE, facts(to, { third: short(third.name) })), to: to.id, why: `This is made up. If ${to.name} and ${third.name} distrust each other, I gain by it.` };
  });
  topic("ask", 150, () => ({ text: pick(ASK, facts(target)), to: target.id, why: `A question to ${target.name}. The way someone answers says more than the answer.` }));
  if (mind.short && mind.spare) topic("need", 400, () => ({ text: pick(NEED, facts(target, { res: mind.short as string, other: mind.spare as string })), to: -1, why: `I am short of ${mind.short} and have ${mind.spare} to spare. Somebody may be the other way round.` }));
  if (mind.losing || mind.way === "walls" || mind.way === "the word") topic("bluff", 420, () => {
    const n = mind.army * 2 + 7, to = mind.wars.map(rival).find(Boolean) ?? target;
    return { text: pick(BLUFF, facts(to, { n })), to: to.id, why: `A bluff. I have ${count(mind.army)} soldiers, not ${n}, but ${to.name} cannot see that from there.` };
  });
  if (o.left < 900) topic("late", 400, () => ({ text: pick(LATE, facts(target, { third: leader.renown > o.me.renown ? short(leader.name) : "somebody" })), to: leader.renown > o.me.renown ? -1 : target.id, why: "Little time is left, and the others should worry about each other." }));

  for (const [key, , make] of remarks.sort((a, b) => a[1] - b[1])) {
    const r = make();
    m.at[key] = now;
    if (r && speak(r)) break;
  }
  return { commands, why };
}

function respond(o: Observation, mind: Mind, l: Letter, about: ReturnType<typeof readLetter>, r: Rival, facts: (r: Rival, extra?: Partial<Facts>) => Facts, pick: (set: Line[], f: Facts) => string, seenOf: (r: Rival) => Observation["known"]): Remark {
  const to = l.private ? r.id : -1, base = { to, reply: l.id };
  const third = o.rivals.find((q) => q.name === about.third);
  switch (about.kind) {
    case "theft": {
      const guilty = mind.robbed.includes(r.id);
      return { ...base, text: pick(guilty ? A_THEFT_LIE : A_THEFT_TRUE, facts(r)), why: guilty ? `${r.name} asks about the stolen goods. That was my thief, so this is a lie.` : `${r.name} suspects me. For once it was not me.` };
    }
    case "peace": return mind.prey === r.id && !mind.losing
      ? { ...base, text: pick(A_NO_PEACE, facts(r)), why: `${r.name} talks of peace, but I have already chosen it as my target.` }
      : { ...base, text: pick(A_PEACE, facts(r)), why: `${r.name} talks of peace. Words are cheap, so I ask for an offer.` };
    case "ally": return { ...base, text: pick(A_ALLY, facts(r, about.third ? { third: short(about.third) } : {})), why: `${r.name} wants company. I leave the door open.` };
    case "threat": return { ...base, text: pick(A_THREAT, facts(r)), why: `${r.name} threatens me. Showing fear would only invite it.` };
    case "trade": {
      const res = (about.res || mind.spare || "wood") as Res, n = Math.floor(o.me.res[res]), rich = n > 120 && res !== mind.short;
      return { ...base, text: pick(rich ? A_TRADE_YES : A_TRADE_NO, facts(r, { res, n })), why: `${r.name} writes about ${res}. I have ${n}, ${rich ? "so I ask for a proper offer" : "which is not enough to sell"}.` };
    }
    case "count": {
      const lie = mind.army < 8 || mind.treachery > 0.35, n = lie ? mind.army + 9 : mind.army;
      return { ...base, text: pick(A_COUNT, facts(r, { n })), why: lie ? `${r.name} asks how many soldiers I have. I say ${n}. It is ${mind.army}.` : `${r.name} asks how many soldiers I have. ${n} is the truth, and it is enough to give pause.` };
    }
    case "third": {
      const k = third && seenOf(third)[0];
      const f = facts(r, { third: short(about.third), other: third?.looks.split(",")[0].replace(" than you", " than I am").replace("as you", "as I am") || (third && third.renown > o.me.renown ? "ahead of me" : "behind me") });
      return k ? { ...base, text: pick(A_THIRD_KNOWN, { ...facts(third!), them: short(r.name), third: short(about.third) }), why: `${r.name} brings up ${about.third}. I have seen a ${k.type} of theirs and say so.` }
        : { ...base, text: pick(A_THIRD, f), why: `${r.name} brings up ${about.third}. I know next to nothing and say as much.` };
    }
    case "thanks": return { ...base, text: pick(A_THANKS, facts(r)), why: `${r.name} is pleased. That is worth keeping.` };
    case "question": return { ...base, text: pick(A_QUESTION, facts(r)), why: `${r.name} asks a question. I answer without giving much away.` };
    case "seen": return { ...base, text: pick(A_SEEN, facts(r)), why: `${r.name} has found my people. Better they know that I noticed.` };
    case "greeting": return { ...base, text: pick(A_GREETING, facts(r)), why: `${r.name} says hello. So do I.` };
    default: return { ...base, text: pick(A_BOAST, facts(r)), why: `${r.name} is loud. I answer so it does not stand alone.` };
  }
}

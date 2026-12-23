/**
 * Phase 5A — Full achievement system.
 * Checks conditions locally (cries data) and remotely (Supabase social data).
 * Saves newly unlocked achievements to Supabase.
 */
import { supabase } from './supabase';
import { Cry } from './storage';
import type { Session } from '@supabase/supabase-js';

import { localDayKey } from './format';
import { isQuickEmotion } from './emotions';
import { countCountries } from './countries';
import { getMyPrivateProfile } from './profile';
// ─── Types ────────────────────────────────────────────────────────────────────

export interface Achievement {
  id: string;
  title: string;
  emoji: string;
  unlockMessage: string;   // shown after unlock (the joke/flavour text)
  howToUnlock: string;     // shown when locked (plain description of the condition)
  isTear: boolean;
  tearEmoji?: string;
  category: 'quantity' | 'timing' | 'geography' | 'emotion' | 'media' | 'social' | 'profile' | 'quirky';
}

// ─── Tear definitions ─────────────────────────────────────────────────────────

export interface TearDef {
  /** Stored in the database and used as the key everywhere; not what is drawn. */
  emoji: string;
  name: string;
  description: string;         // short label (picker, badges)
  howObtained: string;         // full explanation shown in info popup
  achievementId?: string;      // which achievement unlocks it (undefined = special/auto)
  /** Name in ./ui-icons. Emblems sit at 15pt beside a username, where an
      illustration turns to mush and a plain glyph stays readable. */
  icon: string;
  /** Each emblem gets its own colour so a row of them reads as things you
      earned rather than as a row of interface controls. From the palette. */
  color: string;
}

/** Comes with Teardrop Pro. The others are earned, and can never be bought. */
export const CRYSTAL_TEAR = '💎';

/** How many earned tears fit beside a name. The Crystal Tear has its own place. */
export const MAX_SHOWN_TEARS = 3;

export const TEARS: TearDef[] = [
  {
    icon: 'gem', color: '#6fe0e6',
    emoji: CRYSTAL_TEAR, name: 'Crystal Tear', description: 'Teardrop Pro',
    howObtained: 'This person supports Teardrop with Teardrop Pro.',
  },
  {
    icon: 'crown', color: '#f2cf6b',
    emoji: '👑', name: 'Founder', description: 'Among the first 100 users',
    howObtained: 'Obtained from the "Founder" achievement: you were one of the very first 100 people to join Teardrop.',
    achievementId: 'founder',
  },
  {
    icon: 'droplets', color: '#6fa8e0',
    emoji: '🌊', name: 'First Wave', description: 'Among the first 1000 users',
    howObtained: 'Obtained from the "First Wave" achievement: you joined Teardrop within the first 1000 users.',
    achievementId: 'first_wave',
  },
  {
    icon: 'globe', color: '#8fe0a8',
    emoji: '🌍', name: 'World Tear', description: 'Cried in 5+ countries',
    howObtained: 'Obtained from the "World Tear" achievement: you logged cries in 5 different countries.',
    achievementId: 'world_tear',
  },
  {
    icon: 'moon', color: '#a99cf0',
    emoji: '🌙', name: 'Midnight Tear', description: 'Cried between midnight and 4am',
    howObtained: 'Obtained from the "Midnight Tear" achievement: you logged a cry between midnight and 4 AM.',
    achievementId: 'midnight_tear',
  },
];

/** Returns tear info for a given emoji, or undefined if unknown. */
export function getTearInfo(emoji: string): TearDef | undefined {
  return TEARS.find(t => t.emoji === emoji);
}

// ─── Achievement catalogue ────────────────────────────────────────────────────

export const ACHIEVEMENTS: Achievement[] = [
  // ── Quantity ──
  { id: 'first_tear', title: 'First Tear', emoji: '💧', category: 'quantity', isTear: false,
    howToUnlock: "Log your first cry.", unlockMessage: "And so it begins. Welcome to the club nobody asked to join." },
  { id: 'ten_cries', title: 'Getting Good', emoji: '✌️', category: 'quantity', isTear: false,
    howToUnlock: "Log 10 cries in total.", unlockMessage: "You're getting the hang of this." },
  { id: 'fifty_cries', title: 'Veteran Crier', emoji: '🎖️', category: 'quantity', isTear: false,
    howToUnlock: "Log 50 cries in total.", unlockMessage: "Fifty. You're practically a professional at this." },
  { id: 'hundred_cries', title: 'Triple Digits', emoji: '💯', category: 'quantity', isTear: false,
    howToUnlock: "Log 100 cries in total.", unlockMessage: "Triple digits. Therapists hate this one trick." },
  { id: 'five_hundred', title: 'Five Hundred', emoji: '🗂️', category: 'quantity', isTear: false,
    howToUnlock: "Log 500 cries in total.", unlockMessage: "Five hundred cries. A whole archive of feeling." },
  { id: 'thousand_cries', title: 'One Thousand', emoji: '🏛️', category: 'quantity', isTear: false,
    howToUnlock: "Log 1000 cries in total.", unlockMessage: "A thousand. This is your life's work." },
  { id: 'ugly_cry', title: 'Ugly Cry', emoji: '😭', category: 'quantity', isTear: false,
    howToUnlock: "Log 5 cries with maximum intensity (5 of 5).", unlockMessage: "No half measures. Respect." },
  { id: 'single_tear', title: 'A Single Tear', emoji: '😔', category: 'quantity', isTear: false,
    howToUnlock: "Log 10 cries with minimum intensity (1 of 5).", unlockMessage: "Dignified. Controlled. Suspicious." },

  // ── Timing ──
  { id: 'midnight_tear', title: 'Midnight Tear', emoji: '🌙', category: 'timing', isTear: true, tearEmoji: '🌙',
    howToUnlock: "Log a cry between midnight and 4:00 AM.", unlockMessage: "The world's asleep. You're out here feeling things. Valid." },
  { id: 'monday_blues', title: 'Monday Blues', emoji: '😞', category: 'timing', isTear: false,
    howToUnlock: "Log a cry on 5 different Mondays.", unlockMessage: "Mondays really don't miss, do they." },
  { id: 'new_years_cry', title: "New Year's Cry", emoji: '🎆', category: 'timing', isTear: false,
    howToUnlock: "Log a cry on January 1st.", unlockMessage: "New year, same feelings. Cheers." },
  { id: 'lunchtime_crisis', title: 'Lunchtime Crisis', emoji: '🥪', category: 'timing', isTear: false,
    howToUnlock: "Log a cry between 12:00 and 14:00 on a weekday.", unlockMessage: "Sandwich can wait." },
  { id: 'sunday_sadness', title: 'Sunday Sadness', emoji: '😶', category: 'timing', isTear: false,
    howToUnlock: "Log a cry on 5 different Sundays.", unlockMessage: "Ah. The Sunday scaries claimed another one." },
  { id: 'valentine_cry', title: 'Valentine Cry', emoji: '💘', category: 'timing', isTear: false,
    howToUnlock: "Log a cry on February 14th.", unlockMessage: "Ah. February 14th. Of course." },

  // ── Geography ──
  { id: 'home_turf', title: 'Home Turf', emoji: '🏠', category: 'geography', isTear: false,
    howToUnlock: "Log 10 cries within 100m of the same spot.", unlockMessage: "Home sweet home, they say." },
  { id: 'city_hopper', title: 'City Hopper', emoji: '🗺️', category: 'geography', isTear: false,
    howToUnlock: "Log cries in 5 different areas.", unlockMessage: "Spreading the tears around. Sharing is caring." },
  { id: 'world_tear', title: 'World Tear', emoji: '🌍', category: 'geography', isTear: true, tearEmoji: '🌍',
    howToUnlock: "Log cries in 5 different countries.", unlockMessage: "A true citizen of the world. A crying citizen." },
  { id: 'globetrotter', title: 'Globetrotter', emoji: '✈️', category: 'geography', isTear: false,
    howToUnlock: "Log cries in 10 different countries.", unlockMessage: "You've cried on multiple continents. Impressive range." },

  // ── Emotion ──
  { id: 'full_spectrum', title: 'Full Spectrum', emoji: '🌈', category: 'emotion', isTear: false,
    howToUnlock: "Use 10 different emotion types at least once.", unlockMessage: "Congratulations. You contain multitudes." },
  { id: 'complex_soul', title: 'Complex Soul', emoji: '🌀', category: 'emotion', isTear: false,
    howToUnlock: "Log 20 cries with the 'Mixed' emotion.", unlockMessage: "Even you don't know how you feel. Relatable." },
  { id: 'drama', title: 'Drama', emoji: '🎭', category: 'emotion', isTear: false,
    howToUnlock: "Log 10 cries with 'Rage Tears'.", unlockMessage: "The rage. The passion. The tears. Shakespearean." },
  { id: 'anxious_mind', title: 'Anxious Mind', emoji: '🫨', category: 'emotion', isTear: false,
    howToUnlock: "Log 10 cries with 'Anxiety'.", unlockMessage: "The mind never rests. Neither do you." },

  // Streak achievements used to sit here: seven, thirty and a hundred days in a
  // row. They rewarded crying every single day, in an app about crying, and the
  // thirty-day one even carried a tear. Removed rather than reworded — the
  // problem was the mechanic, not the copy.

  // ── Media ──
  { id: 'photographer', title: 'Photographer', emoji: '📷', category: 'media', isTear: false,
    howToUnlock: "Add a photo to 10 cries.", unlockMessage: "Documenting the lows for the scrapbook. Archivist behavior." },
  { id: 'voice_notes', title: 'Voice Notes', emoji: '🎙️', category: 'media', isTear: false,
    howToUnlock: "Add a voice note to 5 cries.", unlockMessage: "Sometimes you just need to hear yourself cry." },
  { id: 'storyteller', title: 'Storyteller', emoji: '📖', category: 'media', isTear: false,
    howToUnlock: "Add a photo, voice note, and text note to the same cry.", unlockMessage: "You really committed to this one." },

  // ── Social ──
  { id: 'first_like', title: 'First Like', emoji: '💙', category: 'social', isTear: false,
    howToUnlock: "Receive your first like on a cry.", unlockMessage: "You are seen." },
  { id: 'appreciated', title: 'Appreciated', emoji: '🌟', category: 'social', isTear: false,
    howToUnlock: "Receive 50 likes across all your cries.", unlockMessage: "Fifty people felt that. Felt you." },
  { id: 'popular_cry', title: 'Popular Cry', emoji: '🏆', category: 'social', isTear: false,
    howToUnlock: "Get 10 or more likes on a single cry.", unlockMessage: "This one resonated. Must've been a good cry." },
  { id: 'listener', title: 'Listener', emoji: '👂', category: 'social', isTear: false,
    howToUnlock: "Leave 50 comments on others' cries.", unlockMessage: "You showed up for people. That matters." },
  { id: 'supportive', title: 'Supportive', emoji: '🤝', category: 'social', isTear: false,
    howToUnlock: "Like 100 cries from others.", unlockMessage: "You're the friend everyone needs." },

  // ── Profile ──
  { id: 'profile_complete', title: 'Profile Complete', emoji: '✅', category: 'profile', isTear: false,
    howToUnlock: "Set your display name, bio, and profile photo.", unlockMessage: "Now they know who you are. Do you?" },
  { id: 'veteran', title: 'Veteran', emoji: '🎗️', category: 'profile', isTear: false,
    howToUnlock: "Be a member for 1 year.", unlockMessage: "One year of tears. You've grown." },
  { id: 'old_timer', title: 'Old Timer', emoji: '🏅', category: 'profile', isTear: false,
    howToUnlock: "Be a member for 2 years.", unlockMessage: "Two years. You're basically furniture here. We love you." },

  // ── Special ──
  { id: 'founder', title: 'Founder', emoji: '👑', category: 'profile', isTear: true, tearEmoji: '👑',
    howToUnlock: "Be among the first 100 users to join.", unlockMessage: "You were here before anyone else knew this place existed." },
  { id: 'first_wave', title: 'First Wave', emoji: '🌊', category: 'profile', isTear: true, tearEmoji: '🌊',
    howToUnlock: "Be among the first 1000 users to join.", unlockMessage: "You caught the wave before it was cool." },

  // ── Quirky ──
  { id: 'marathon', title: 'Marathon', emoji: '🏃', category: 'quirky', isTear: false,
    howToUnlock: "Log 3 or more cries in a single day.", unlockMessage: "Three times in one day. Hope tomorrow is better." },
  { id: 'dramatic', title: 'Dramatic', emoji: '🎬', category: 'quirky', isTear: false,
    howToUnlock: "Log a cry with max intensity and a voice note.", unlockMessage: "Max intensity plus voice note. A performance." },
  { id: 'commuter_cry', title: 'Commuter Cry', emoji: '🚂', category: 'quirky', isTear: false,
    howToUnlock: "Log a cry during rush hour on a weekday (7 to 9 AM or 5 to 7 PM).", unlockMessage: "Rush hour feelings. No one even noticed." },
];

export function getAchievement(id: string): Achievement | undefined {
  return ACHIEVEMENTS.find(a => a.id === id);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Returns YYYY-MM-DD in the device's local timezone (avoids UTC midnight drift). */
function toLocalDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  // en-CA locale uses YYYY-MM-DD format natively
  return d.toLocaleDateString('en-CA');
}

// ─── Local conditions check ───────────────────────────────────────────────────

function checkLocalConditions(cries: Cry[]): Set<string> {
  const ok = new Set<string>();
  const n = cries.length;

  // Quantity
  if (n >= 1) ok.add('first_tear');
  if (n >= 10) ok.add('ten_cries');
  if (n >= 50) ok.add('fifty_cries');
  if (n >= 100) ok.add('hundred_cries');
  if (n >= 500) ok.add('five_hundred');
  if (n >= 1000) ok.add('thousand_cries');
  if (cries.filter(c => c.intensity === 5).length >= 5) ok.add('ugly_cry');
  if (cries.filter(c => c.intensity === 1).length >= 10) ok.add('single_tear');

  // Timing
  if (cries.some(c => { const h = new Date(c.createdAt).getHours(); return h < 4; }))
    ok.add('midnight_tear');

  const mondayDays = new Set(
    cries.filter(c => new Date(c.createdAt).getDay() === 1).map(c => localDayKey(c.createdAt))
  );
  if (mondayDays.size >= 5) ok.add('monday_blues');

  if (cries.some(c => { const d = new Date(c.createdAt); return d.getMonth() === 0 && d.getDate() === 1; }))
    ok.add('new_years_cry');

  if (cries.some(c => {
    const d = new Date(c.createdAt), h = d.getHours(), day = d.getDay();
    return h >= 12 && h < 14 && day >= 1 && day <= 5;
  })) ok.add('lunchtime_crisis');

  const sundayDays = new Set(
    cries.filter(c => new Date(c.createdAt).getDay() === 0).map(c => localDayKey(c.createdAt))
  );
  if (sundayDays.size >= 5) ok.add('sunday_sadness');

  if (cries.some(c => { const d = new Date(c.createdAt); return d.getMonth() === 1 && d.getDate() === 14; }))
    ok.add('valentine_cry');

  // Geography — home_turf (10+ cries within 100m of one spot).
  // Bucket by ~111m latitude bands so each anchor only compares against its own
  // and the two neighbouring bands — near-linear instead of O(n²), which froze
  // the JS thread for seconds once a user passed a few hundred cries.
  if (n >= 10) {
    const bandFor = (lat: number) => Math.round(lat / 0.001);
    const bands = new Map<number, Cry[]>();
    for (const c of cries) {
      const b = bandFor(c.latitude);
      const list = bands.get(b);
      if (list) list.push(c); else bands.set(b, [c]);
    }
    outer: for (const anchor of cries) {
      const base = bandFor(anchor.latitude);
      let nearby = 0;
      for (let d = -1; d <= 1; d++) {
        for (const c of bands.get(base + d) ?? []) {
          if (haversineM(anchor.latitude, anchor.longitude, c.latitude, c.longitude) <= 100) {
            if (++nearby >= 10) { ok.add('home_turf'); break outer; }
          }
        }
      }
    }
  }

  // Geography — city_hopper (5+ distinct ~11km grid cells)
  const regions = new Set(cries.map(c => `${c.latitude.toFixed(1)},${c.longitude.toFixed(1)}`));
  if (regions.size >= 5) ok.add('city_hopper');

  // Geography — countries
  const countries = countCountries(cries);
  if (countries >= 5) ok.add('world_tear');
  if (countries >= 10) ok.add('globetrotter');

  // Emotion
  // A one-tap log has no feeling yet, so it can't count as one of the ten.
  const emotions = new Set(cries.filter(c => !isQuickEmotion(c.emotion)).map(c => c.emotion));
  // Ten, not EMOTIONS.length: this unlocked at ten when there were ten, and
  // raising it with the count would take the badge back off the people who
  // already earned it. The wording says ten rather than "all" for the same reason.
  if (emotions.size >= 10) ok.add('full_spectrum');
  if (cries.filter(c => c.emotion === 'mixed').length >= 20) ok.add('complex_soul');
  if (cries.filter(c => c.emotion === 'rage').length >= 10) ok.add('drama');
  if (cries.filter(c => c.emotion === 'anxiety').length >= 10) ok.add('anxious_mind');

  // Media
  if (cries.filter(c => c.photoUri).length >= 10) ok.add('photographer');
  if (cries.filter(c => c.audioUri).length >= 5) ok.add('voice_notes');
  if (cries.some(c => c.photoUri && c.audioUri && c.note)) ok.add('storyteller');

  // Quirky — marathon (3+ in one day)
  const byDay: Record<string, number> = {};
  for (const c of cries) {
    const d = localDayKey(c.createdAt);
    byDay[d] = (byDay[d] ?? 0) + 1;
  }
  if (Object.values(byDay).some(v => v >= 3)) ok.add('marathon');

  // Quirky — dramatic (audio + intensity 5)
  if (cries.some(c => c.audioUri && c.intensity === 5)) ok.add('dramatic');

  // Quirky — commuter_cry (rush hour on weekday)
  if (cries.some(c => {
    const d = new Date(c.createdAt), h = d.getHours(), day = d.getDay();
    return day >= 1 && day <= 5 && ((h >= 7 && h < 9) || (h >= 17 && h < 19));
  })) ok.add('commuter_cry');

  return ok;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Null when the server could not be asked. */
export async function getUnlockedAchievements(userId: string): Promise<{ id: string; unlocked_at: string }[] | null> {
  const { data, error } = await supabase
    .from('achievements_unlocked')
    .select('achievement_id, unlocked_at')
    .eq('user_id', userId)
    .order('unlocked_at', { ascending: false });
  if (error) return null;
  return (data ?? []).map(r => ({ id: r.achievement_id, unlocked_at: r.unlocked_at }));
}

/**
 * Check all achievements, save new ones to Supabase, and return newly unlocked ones.
 * Call after cry save and on profile load.
 */
export async function checkAndSaveAchievements(
  cries: Cry[],
  session: Session
): Promise<Achievement[]> {
  const userId = session.user.id;

  // Already unlocked. Without an answer everything would look new, and old
  // achievements would be celebrated again.
  const { data: unlocked, error: unlockedErr } = await supabase
    .from('achievements_unlocked')
    .select('achievement_id')
    .eq('user_id', userId);
  if (unlockedErr || !unlocked) return [];
  const already = new Set(unlocked.map(a => a.achievement_id));

  // Local check
  const toUnlock = new Set(checkLocalConditions(cries));

  // Remote checks (best-effort — don't block on errors)
  try {
    // Profile completeness
    const [{ data: prof }, mine] = await Promise.all([
      supabase.from('profiles').select('display_name, avatar_uri').eq('id', userId).single(),
      getMyPrivateProfile(),
    ]);
    if (prof?.display_name && mine?.bio && prof?.avatar_uri) toUnlock.add('profile_complete');

    // Account age
    const ageMs = Date.now() - new Date(session.user.created_at).getTime();
    if (ageMs >= 365 * 86400000) toUnlock.add('veteran');
    if (ageMs >= 730 * 86400000) toUnlock.add('old_timer');

    // Founder / First Wave — use SECURITY DEFINER RPC to bypass RLS
    const { data: rankData } = await supabase.rpc('get_registration_rank', {
      user_created_at: session.user.created_at,
    });
    const rank = typeof rankData === 'number' ? rankData : 9999;
    if (rank < 100) toUnlock.add('founder');
    if (rank < 1000) toUnlock.add('first_wave');

    // Likes received on own cries
    const { data: ownCries } = await supabase.from('cries').select('id').eq('user_id', userId);
    const ownIds = (ownCries ?? []).map(c => c.id);
    if (ownIds.length > 0) {
      const { data: likeRows } = await supabase.from('likes').select('cry_id').in('cry_id', ownIds);
      const rows = likeRows ?? [];
      if (rows.length >= 1) toUnlock.add('first_like');
      if (rows.length >= 50) toUnlock.add('appreciated');
      const perCry: Record<string, number> = {};
      for (const l of rows) perCry[l.cry_id] = (perCry[l.cry_id] ?? 0) + 1;
      if (Object.values(perCry).some(v => v >= 10)) toUnlock.add('popular_cry');
    }

    // Comments given
    const { count: commentsGiven } = await supabase
      .from('comments').select('*', { count: 'exact', head: true }).eq('user_id', userId);
    if ((commentsGiven ?? 0) >= 50) toUnlock.add('listener');

    // Likes given
    const { count: likesGiven } = await supabase
      .from('likes').select('*', { count: 'exact', head: true }).eq('user_id', userId);
    if ((likesGiven ?? 0) >= 100) toUnlock.add('supportive');
  } catch (e) {
    console.warn('[achievements] remote check error:', e);
  }

  // Filter to only newly unlocked
  const newIds = [...toUnlock].filter(id => !already.has(id));
  if (newIds.length === 0) return [];

  // Save to Supabase — proper error handling (no .throwOnError which doesn't exist in this SDK version)
  const { error: insertErr } = await supabase.from('achievements_unlocked').insert(
    newIds.map(achievement_id => ({ user_id: userId, achievement_id }))
  );
  if (insertErr) console.warn('[achievements] insert error:', insertErr.message);

  // Update earned_tears on profiles for tear-bearing achievements
  const newTears = newIds
    .map(id => ACHIEVEMENTS.find(a => a.id === id))
    .filter(a => a?.isTear && a.tearEmoji)
    .map(a => a!.tearEmoji!);

  if (newTears.length > 0) {
    // Fetch current earned_tears first
    const { data: profData, error: profErr } = await supabase
      .from('profiles').select('earned_tears').eq('id', userId).single();
    const current: string[] = profData?.earned_tears ?? [];
    const merged = [...new Set([...current, ...newTears])];
    // Writing without knowing what was there would throw away earned tears.
    if (!profErr) await supabase.from('profiles').update({ earned_tears: merged }).eq('id', userId);
  }

  return newIds.map(id => ACHIEVEMENTS.find(a => a.id === id)).filter(Boolean) as Achievement[];
}

/**
 * Get all earned tears for a user (from achievements + special status).
 */
export async function getEarnedTears(userId: string): Promise<string[] | null> {
  const { data, error } = await supabase
    .from('profiles').select('earned_tears').eq('id', userId).single();
  return error ? null : data?.earned_tears ?? [];
}

/** What to draw beside a name: the Crystal Tear first, then up to three earned. */
export function shownTears(selected: string[] | null | undefined): string[] {
  const all = selected ?? [];
  const earned = all.filter(t => t !== CRYSTAL_TEAR).slice(0, MAX_SHOWN_TEARS);
  return all.includes(CRYSTAL_TEAR) ? [CRYSTAL_TEAR, ...earned] : earned;
}

/**
 * Update which tears the user displays. The Crystal Tear is saved last, since
 * versions before 1.2.0 only draw the first three: there the earned ones stay.
 * False when it was not saved.
 */
export async function setSelectedTears(userId: string, tears: string[]): Promise<boolean> {
  const shown = shownTears(tears);
  const { error } = await supabase
    .from('profiles')
    .update({
      selected_tears: [
        ...shown.filter(t => t !== CRYSTAL_TEAR),
        ...shown.filter(t => t === CRYSTAL_TEAR),
      ],
    })
    .eq('id', userId);
  return !error;
}

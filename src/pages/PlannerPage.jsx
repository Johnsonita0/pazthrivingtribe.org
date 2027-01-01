import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import AOS from 'aos';
import 'aos/dist/aos.css';
import ProductCover from '../components/ProductCover';
import { legalDocuments } from '../legalDocuments';
import { isSupabaseStub, plannerSupabase } from '../supabaseClient';
import { decodeVapidPublicKey } from '../utils/webPush';
import './PlannerPage.css';

const PLANNER_API_URL = (import.meta.env.VITE_PLANNER_API_URL || '').replace(/\/$/, '');
const plannerApiUrl = `${PLANNER_API_URL}/api/planner-data`;
const plannerPushApiUrl = `${PLANNER_API_URL}/api/planner-push`;
const plannerAccountWelcomeApiUrl = `${PLANNER_API_URL}/api/planner-account-welcome`;
const plannerMemoryVerseApiUrl = `${PLANNER_API_URL}/api/planner-memory-verse`;
let plannerSessionRefreshPromise;

async function fetchPlannerData(url, accessToken, options = {}) {
  const sendRequest = (token) => fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${token}` }
  });
  let response = await sendRequest(accessToken);
  if (response.status !== 401) return response;

  if (!plannerSessionRefreshPromise) {
    plannerSessionRefreshPromise = plannerSupabase.auth.refreshSession()
      .finally(() => { plannerSessionRefreshPromise = null; });
  }
  const { data, error } = await plannerSessionRefreshPromise;
  const refreshedToken = data?.session?.access_token;
  if (error || !refreshedToken) {
    throw new Error('Your planner session expired. Sign in again to continue.');
  }

  response = await sendRequest(refreshedToken);
  return response;
}

const DEFAULT_PLAN_YEAR = new Date().getFullYear();
const IDLE_SIGN_OUT_MS = 30 * 60 * 1000;
const PENDING_ACCOUNT_WELCOME_KEY = 'paz-planner-pending-account-welcome';
const PLANNER_INSTALLED_KEY = 'paz-planner-installed-v1';
const PLANNER_GUIDE_SEEN_KEY_PREFIX = 'paz-planner-mentor-guide-seen-v1';
const PLANNER_NOTIFICATION_PROMPT_KEY_PREFIX = 'paz-planner-notification-prompt-v1';
const PLANNER_SOCIAL_LINKS = [
  ['Facebook', 'https://facebook.com/pazthrivingtribe', 'fa-facebook-f'],
  ['Instagram', 'https://instagram.com/pazthrivingtribe', 'fa-instagram'],
  ['Twitter', 'https://twitter.com/pazthrivingtribe', 'fa-twitter'],
  ['YouTube', 'https://youtube.com/@pazthrivingtribe', 'fa-youtube'],
  ['LinkedIn', 'https://linkedin.com/company/pazthrivingtribe', 'fa-linkedin-in'],
];

const isPublicShopBook = (product) => {
  const status = String(product.status || '').toLowerCase();
  const availableInShop = status === 'published' || (!product.vendor_id && status === 'approved');
  const bookType = `${product.vendor_type || product.vendorType || ''} ${product.category || ''}`;
  return availableInShop && /book|ebook|workbook/i.test(bookType);
};

const getShopBookUrl = (book) => {
  const slug = String(book.title || book.id || 'book')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `https://pazthrivingtribe.org/shop?product=${encodeURIComponent(slug)}&app=1`;
};

const getShopBookActionLabel = (book) => (book.is_free ?? book.isFree) === true ? 'Read now' : 'Order now';

function savePendingAccountWelcome(details) {
  try {
    window.sessionStorage.setItem(PENDING_ACCOUNT_WELCOME_KEY, JSON.stringify(details));
  } catch (error) {
    console.warn('Planner welcome email retry state could not be saved.', error);
  }
}

function getPendingAccountWelcome() {
  try {
    const value = window.sessionStorage.getItem(PENDING_ACCOUNT_WELCOME_KEY);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    console.warn('Planner welcome email retry state could not be read.', error);
    return null;
  }
}

function clearPendingAccountWelcome() {
  try {
    window.sessionStorage.removeItem(PENDING_ACCOUNT_WELCOME_KEY);
  } catch (error) {
    console.warn('Planner welcome email retry state could not be cleared.', error);
  }
}

async function requestPlannerAccountWelcome(userId, year, accessToken) {
  const response = await fetch(plannerAccountWelcomeApiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ userId, year })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not send the planner welcome email.');
  return result;
}

function isPlannerInstalled() {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(display-mode: standalone)').matches === true || window.navigator.standalone === true) {
    return true;
  }
  try {
    return window.localStorage.getItem(PLANNER_INSTALLED_KEY) === 'true';
  } catch (error) {
    console.warn('Planner installation state could not be read.', error);
    return false;
  }
}

function rememberPlannerInstalled() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLANNER_INSTALLED_KEY, 'true');
  } catch (error) {
    console.warn('Planner installation state could not be saved.', error);
  }
}

function readPlannerPreference(key, userId) {
  if (typeof window === 'undefined' || !userId) return false;
  try {
    return window.localStorage.getItem(`${key}:${userId}`) === 'true';
  } catch (error) {
    console.warn('Planner guide preference could not be read.', error);
    return false;
  }
}

function savePlannerPreference(key, userId) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${key}:${userId}`, 'true');
  } catch (error) {
    console.warn('Planner guide preference could not be saved.', error);
  }
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 1
      && (navigator.platform === 'MacIntel' || /Macintosh/i.test(navigator.userAgent)));
}

const GOAL_STATUS_OPTIONS = [
  { value: 'not-started', label: 'Not started' },
  { value: 'in-progress', label: 'In progress' },
  { value: 'achieved', label: 'Achieved' }
];

function createPlannerGoalId() {
  return globalThis.crypto?.randomUUID?.() || `goal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function createPlannerGoal() {
  return {
    id: createPlannerGoalId(),
    goal: '',
    action: '',
    goalDueDate: '',
    goalStatus: 'not-started',
    growthFocusIndex: '',
    growthMilestone: '',
    growthMilestoneDueDate: '',
    growthMilestoneStatus: 'not-started',
    growthAchievement: ''
  };
}

function normalizePlannerStatus(value) {
  const status = String(value ?? '').toLowerCase();
  return GOAL_STATUS_OPTIONS.some((option) => option.value === status) ? status : 'not-started';
}

function normalizePlannerDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

const PLANNER_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function parsePlannerDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  return match ? { year: match[1], month: match[2], day: match[3] } : { year: '', month: '', day: '' };
}

function PlannerDateInput({ label, value, onChange }) {
  const [draft, setDraft] = useState(() => ({ sourceValue: value, parts: parsePlannerDateParts(value) }));
  const parts = draft.sourceValue === value ? draft.parts : parsePlannerDateParts(value);
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 41 }, (_, index) => String(currentYear + index));

  if (parts.year && !years.includes(parts.year)) {
    years.push(parts.year);
    years.sort((left, right) => Number(left) - Number(right));
  }

  const yearForDays = Number(parts.year) || 2000;
  const dayCount = parts.month ? new Date(yearForDays, Number(parts.month), 0).getDate() : 31;
  const updatePart = (part, nextValue) => {
    const next = { ...parts, [part]: nextValue };
    if (next.month && next.day) {
      const daysInMonth = new Date(Number(next.year) || 2000, Number(next.month), 0).getDate();
      next.day = String(Math.min(Number(next.day), daysInMonth)).padStart(2, '0');
    }
    setDraft({ sourceValue: value, parts: next });
    onChange(next.year && next.month && next.day ? `${next.year}-${next.month}-${next.day}` : '');
  };

  return (
    <div className="planner-field planner-date-field">
      <span>{label}</span>
      <div className="planner-date-picker" role="group" aria-label={label}>
        <select aria-label={`${label}: day`} value={parts.day} onChange={(event) => updatePart('day', event.target.value)}>
          <option value="">Day</option>
          {Array.from({ length: dayCount }, (_, index) => {
            const day = String(index + 1).padStart(2, '0');
            return <option key={day} value={day}>{day}</option>;
          })}
        </select>
        <select aria-label={`${label}: month`} value={parts.month} onChange={(event) => updatePart('month', event.target.value)}>
          <option value="">Month</option>
          {PLANNER_MONTHS.map((month, index) => {
            const monthValue = String(index + 1).padStart(2, '0');
            return <option key={monthValue} value={monthValue}>{month}</option>;
          })}
        </select>
        <select aria-label={`${label}: year`} value={parts.year} onChange={(event) => updatePart('year', event.target.value)}>
          <option value="">Year</option>
          {years.map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
      </div>
    </div>
  );
}

function PlannerSignaturePad({ value, onChange }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const hasImageSignature = typeof value === 'string' && value.startsWith('data:image/');

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!hasImageSignature) return undefined;

    let active = true;
    const image = new Image();
    image.onload = () => {
      if (active) context.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    image.onerror = () => console.error('Saved planner signature could not be restored.');
    image.src = value;
    return () => {
      active = false;
      image.onload = null;
      image.onerror = null;
    };
  }, [hasImageSignature, value]);

  const getPoint = (event) => {
    const canvas = canvasRef.current;
    const bounds = canvas?.getBoundingClientRect();
    if (!canvas || !bounds?.width || !bounds.height) return null;
    return {
      x: (event.clientX - bounds.left) * (canvas.width / bounds.width),
      y: (event.clientY - bounds.top) * (canvas.height / bounds.height)
    };
  };

  const startDrawing = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const point = getPoint(event);
    if (!canvas || !context || !point) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    context.beginPath();
    context.moveTo(point.x, point.y);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = 4;
    context.strokeStyle = '#143f32';
    drawingRef.current = true;
  };

  const continueDrawing = (event) => {
    if (!drawingRef.current) return;
    const context = canvasRef.current?.getContext('2d');
    const point = getPoint(event);
    if (!context || !point) return;
    context.lineTo(point.x, point.y);
    context.stroke();
  };

  const finishDrawing = () => {
    const canvas = canvasRef.current;
    if (!drawingRef.current || !canvas) return;
    drawingRef.current = false;
    onChange(canvas.toDataURL('image/png'));
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    context?.clearRect(0, 0, canvas.width, canvas.height);
    drawingRef.current = false;
    onChange('');
  };

  return (
    <div className="planner-signature-field">
      <div className="planner-signature-heading">
        <span>Your signature</span>
        <button type="button" className="planner-signature-clear" onClick={clearSignature} disabled={!value}>Clear</button>
      </div>
      <div className={`planner-signature-pad${value ? ' has-signature' : ''}`}>
        <canvas
          ref={canvasRef}
          width="720"
          height="180"
          aria-label="Draw your signature here"
          onPointerDown={startDrawing}
          onPointerMove={continueDrawing}
          onPointerUp={finishDrawing}
          onPointerCancel={finishDrawing}
        />
        {!value && <span aria-hidden="true">Sign here</span>}
      </div>
      {value && !hasImageSignature && <p className="planner-legacy-signature">Previously saved signature: {value}</p>}
      <p className="planner-signature-hint">Use your finger or mouse. Your signature and signed date and time save automatically.</p>
    </div>
  );
}

function formatPlannerSignedAt(value) {
  const signedAt = String(value || '');
  if (!signedAt.includes('T')) return signedAt;
  const date = new Date(signedAt);
  if (!Number.isFinite(date.getTime())) return signedAt;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

const EMPTY_PLANNER = {
  name: '',
  gender: '',
  theme: '',
  review: Array(7).fill(''),
  lesson: '',
  ratings: Array(10).fill(''),
  focusAreas: Array(3).fill(''),
  focusMilestones: Array(3).fill(''),
  focusMilestoneDueDates: Array(3).fill(''),
  focusMilestoneStatuses: Array(3).fill('not-started'),
  growth: Array(7).fill(''),
  qualities: Array(3).fill(''),
  goals: Array.from({ length: 1 }, createPlannerGoal),
  lifeSetupComplete: false,
  yearSetupComplete: false,
  growthSetupComplete: false,
  firstStep: '',
  stop: Array(5).fill(''),
  start: Array(5).fill(''),
  continue: Array(5).fill(''),
  accountability: Array(4).fill(''),
  word: '',
  signature: '',
  signedDate: '',
  declarationAgreed: false
};

const LIFE_QUESTIONS = [
  'What are five things I am grateful for in {reviewYear}?',
  'What are my three biggest achievements this year?',
  'What did I learn about myself?',
  'What was my biggest challenge, and how did I handle it?',
  'What opportunities did I miss, and why?',
  'What am I proud of?',
  'If I could change three things about {reviewYear}, what would they be?'
];
const LIFE_AREAS = [
  'Spiritual growth and relationship with God',
  'Academic performance and discipline',
  'Character and integrity',
  'Respect and relationship with family',
  'Friendships and relationships',
  'Time management and responsibility',
  'Physical health and fitness',
  'Digital habits and screen time',
  'Personal skills and talents',
  'Contribution to others and community'
];
const GROWTH_AREAS = [
  {
    title: 'My spiritual life',
    questions: ['How consistent am I with prayer and Bible study?', 'What spiritual habits do I want to develop?', 'What Bible character or principle do I want to learn from?'],
    prompt: 'My {planYear} spiritual goals'
  },
  {
    title: 'Academics and intellectual growth',
    questions: ['What were my academic strengths and weaknesses in {reviewYear}?', 'Which subjects need more attention?', 'What new knowledge or books do I want to explore?', 'How will I improve my study habits?'],
    prompt: 'My academic goals'
  },
  {
    title: 'Character and values',
    questions: ['What character traits do I need to improve?', 'Am I honest, respectful, disciplined and accountable?', 'How do I respond when corrected?', 'Do my actions reflect the values I claim to have?'],
    prompt: 'Three qualities I want to develop'
  },
  {
    title: 'Relationships and family',
    questions: ['How can I become a better son, brother and friend?', 'Who are the people influencing my decisions?', 'How can I communicate better and show more appreciation?'],
    prompt: 'My relationship goals'
  },
  {
    title: 'Skills, talents and personal development',
    questions: ['What talent or skill do I want to develop?', 'What new skill can make me more useful and productive?', 'What book, course or practical project will I undertake?'],
    prompt: 'My skill-development goal'
  },
  {
    title: 'Health and lifestyle',
    questions: ['Am I getting enough sleep and exercise?', 'Am I eating well and taking care of my body?', 'How much time do I spend on my phone and social media?', 'What habits should I stop or reduce?'],
    prompt: 'My health and lifestyle goals'
  },
  {
    title: 'Leadership, service and value addition',
    questions: ['How can I make a positive difference at home, school or church?', 'What responsibility can I take up?', 'How can I use my gifts to help someone else?'],
    prompt: 'My contribution to others in {planYear}'
  }
];
const ACCOUNTABILITY_QUESTIONS = [
  'Who can help me stay accountable?',
  'How often will I review my progress?',
  'What will I do when I experience setbacks?',
  'When will I review my goals?'
];
const formatYearText = (text, planYear) => text
  .replaceAll('{planYear}', String(planYear))
  .replaceAll('{reviewYear}', String(planYear - 1));

function normalizePlanner(value) {
  const source = value && typeof value === 'object' ? value : {};
  const array = (key, length, fallback) => Array.from({ length }, (_, index) => source[key]?.[index] ?? fallback[index]);
  const sourceGoals = Array.isArray(source.goals) ? source.goals : EMPTY_PLANNER.goals;
  const normalized = {
    ...EMPTY_PLANNER,
    ...source,
    gender: source.gender === 'woman' ? 'female' : source.gender === 'man' ? 'male' : typeof source.gender === 'string' ? source.gender : '',
    declarationAgreed: source.declarationAgreed === true,
    lifeSetupComplete: source.lifeSetupComplete === true,
    yearSetupComplete: source.yearSetupComplete === true,
    growthSetupComplete: source.growthSetupComplete === true,
    review: array('review', 7, EMPTY_PLANNER.review),
    ratings: array('ratings', 10, EMPTY_PLANNER.ratings),
    focusAreas: array('focusAreas', 3, EMPTY_PLANNER.focusAreas),
    focusMilestones: array('focusMilestones', 3, EMPTY_PLANNER.focusMilestones),
    focusMilestoneDueDates: array('focusMilestoneDueDates', 3, EMPTY_PLANNER.focusMilestoneDueDates).map(normalizePlannerDate),
    focusMilestoneStatuses: array('focusMilestoneStatuses', 3, EMPTY_PLANNER.focusMilestoneStatuses).map(normalizePlannerStatus),
    growth: array('growth', 7, EMPTY_PLANNER.growth),
    qualities: array('qualities', 3, EMPTY_PLANNER.qualities),
    goals: sourceGoals.map((goal) => {
      const sourceGoal = goal && typeof goal === 'object' && !Array.isArray(goal) ? goal : {};
      return {
        ...createPlannerGoal(),
        ...sourceGoal,
        id: typeof sourceGoal.id === 'string' && sourceGoal.id.trim() ? sourceGoal.id : createPlannerGoalId(),
        goalDueDate: normalizePlannerDate(sourceGoal.goalDueDate),
        goalStatus: normalizePlannerStatus(sourceGoal.goalStatus),
        growthMilestoneDueDate: normalizePlannerDate(sourceGoal.growthMilestoneDueDate),
        growthMilestoneStatus: normalizePlannerStatus(sourceGoal.growthMilestoneStatus)
      };
    }),
    stop: array('stop', 5, EMPTY_PLANNER.stop),
    start: array('start', 5, EMPTY_PLANNER.start),
    continue: array('continue', 5, EMPTY_PLANNER.continue),
    accountability: array('accountability', 4, EMPTY_PLANNER.accountability)
  };
  if (!normalized.yearSetupComplete) normalized.yearSetupComplete = hasActionableGoal(normalized);
  if (!normalized.growthSetupComplete) normalized.growthSetupComplete = hasSavedGrowthData(normalized);
  return normalized;
}

function measureProgress(values) {
  const completed = values.filter((value) => String(value ?? '').trim().length > 0).length;
  return {
    completed,
    total: values.length,
    percent: values.length ? Math.round((completed / values.length) * 100) : 0
  };
}

function measurePlannerProgress(planner) {
  const life = measureProgress([
    planner.name, planner.gender, planner.theme, ...planner.review, planner.lesson,
    ...planner.ratings, ...planner.focusAreas
  ]);
  const growth = measureProgress([
    ...planner.growth,
    ...planner.qualities,
    ...planner.focusMilestones,
    ...planner.goals
      .filter((goal) => String(goal.goal ?? '').trim())
      .flatMap((goal) => [goal.growthFocusIndex, goal.growthMilestone, goal.growthAchievement])
  ]);
  const year = measureProgress([
    ...planner.goals.flatMap((goal) => [goal.goal, goal.action]),
    planner.firstStep, ...planner.stop, ...planner.start, ...planner.continue,
    ...planner.accountability, planner.word, planner.signature, planner.signedDate,
    planner.declarationAgreed ? 'confirmed' : ''
  ]);
  const sections = [life, growth, year];
  const total = sections.reduce((sum, section) => sum + section.total, 0);
  const completed = sections.reduce((sum, section) => sum + section.completed, 0);
  const ratings = planner.ratings.map(Number).filter((rating) => rating >= 1 && rating <= 5);
  const goalsNamed = planner.goals.filter((goal) => String(goal.goal ?? '').trim()).length;
  const goalsActionable = planner.goals.filter((goal) => String(goal.goal ?? '').trim() && String(goal.action ?? '').trim()).length;
  return {
    life,
    growth,
    year,
    total: total ? Math.round((completed / total) * 100) : 0,
    lifeAverage: ratings.length
      ? (ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length).toFixed(1)
      : null,
    ratedAreas: ratings.length,
    goalsNamed,
    goalsActionable
  };
}

function hasActionableGoal(planner) {
  return planner.goals.some((goal) => String(goal.goal ?? '').trim() && String(goal.action ?? '').trim());
}

function hasSavedGrowthData(planner) {
  const values = [
    ...planner.growth,
    ...planner.qualities,
    ...planner.focusMilestones,
    ...planner.focusMilestoneDueDates,
    ...planner.focusMilestoneStatuses.filter((status) => status !== 'not-started'),
    ...planner.goals.flatMap((goal) => [
      goal.growthFocusIndex,
      goal.growthMilestone,
      goal.growthMilestoneDueDate,
      goal.growthMilestoneStatus !== 'not-started' ? goal.growthMilestoneStatus : '',
      goal.growthAchievement
    ])
  ];
  return values.some((value) => String(value ?? '').trim());
}

const PLANNER_GUIDE_STEPS = [
  {
    id: 'life',
    tab: 'life',
    title: 'My Life',
    message: 'Start with an honest reflection. Complete your profile, reflections, ratings and focus areas, then save to continue.',
    action: 'Open My Life',
    isComplete: (planner) => planner.lifeSetupComplete === true
  },
  {
    id: 'year',
    tab: 'year',
    title: 'Current Year',
    message: 'Turn your reflection into an actionable plan. Add a goal and its next action, then save your Current Year plan.',
    action: 'Open Current Year',
    isComplete: (planner) => planner.yearSetupComplete === true
  },
  {
    id: 'growth',
    tab: 'growth',
    title: 'My Growth',
    message: 'Connect your goals to growth milestones and habits. Add what matters to you, then save your progress.',
    action: 'Open My Growth',
    isComplete: (planner) => planner.growthSetupComplete === true
  }
];

const PLANNER_MENTOR_TIPS = [
  'Start with one honest reflection. What went well this year?',
  'Choose one meaningful goal before adding more.',
  'Make each goal actionable by naming your next small step.',
  'Review your plan weekly and adjust it without judgment.',
  'Celebrate progress, not only completed goals.',
  'Connect growth milestones to habits you can practice.'
];

function getNextPlannerGuideStep(planner) {
  return PLANNER_GUIDE_STEPS.find((step) => !step.isComplete(planner)) || null;
}

function getPlannerLaunchState() {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const year = Number(params.get('year'));
  const step = params.get('mentorStep');
  return {
    year: Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null,
    step: ['life', 'year', 'growth'].includes(step) ? step : null
  };
}

const PLANNER_ONBOARDING_SLIDES = [
  {
    id: 'life',
    eyebrow: 'REFLECT',
    title: 'My Life',
    copy: 'Look back with honesty and gratitude. Reflect on the past year, recognize what matters, and choose a theme for the year ahead.',
    artLabel: 'An open journal with reflection prompts'
  },
  {
    id: 'year',
    eyebrow: 'MAKE A PLAN',
    title: 'Current Year',
    copy: 'Turn what you learned into meaningful goals, practical next steps, and commitments for the year. Complete and save My Life to unlock this section.',
    artLabel: 'A calendar with a goal checklist'
  },
  {
    id: 'growth',
    eyebrow: 'GROW WITH INTENTION',
    title: 'My Growth',
    copy: 'Choose the habits, skills, and character you want to develop, then set milestones to help you notice your progress. This opens after you set your Current Year goals.',
    artLabel: 'A growing plant beside progress milestones'
  }
];

function PlannerOnboardingIllustration({ slide }) {
  return (
    <svg className={`planner-onboarding-art planner-onboarding-art-${slide}`} viewBox="0 0 360 260" role="img" aria-label={PLANNER_ONBOARDING_SLIDES.find((item) => item.id === slide)?.artLabel}>
      <ellipse className="planner-onboarding-art-shadow" cx="180" cy="225" rx="116" ry="13" />
      <circle className="planner-onboarding-art-orbit" cx="180" cy="127" r="91" />
      {slide === 'life' && (
        <>
          <rect className="planner-onboarding-art-card planner-onboarding-float" x="91" y="53" width="178" height="149" rx="17" />
          <path className="planner-onboarding-art-spine" d="M180 57v141" />
          <path className="planner-onboarding-art-lines" d="M111 89h49m-49 13h42m-42 43h48m-48 13h40m43-69h47m-47 13h41m-41 43h46m-46 13h37" />
          <path className="planner-onboarding-art-heart planner-onboarding-float" d="M180 127c-12-17-34 1 0 24 34-23 12-41 0-24Z" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-one" cx="72" cy="85" r="5" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-two" cx="286" cy="169" r="7" />
          <path className="planner-onboarding-art-star" d="m277 56 4 9 10 1-8 7 2 10-8-5-9 5 3-10-8-7 10-1z" />
        </>
      )}
      {slide === 'year' && (
        <>
          <rect className="planner-onboarding-art-calendar planner-onboarding-float" x="104" y="48" width="152" height="159" rx="16" />
          <path className="planner-onboarding-art-calendar-top" d="M104 84h152" />
          <path className="planner-onboarding-art-ring" d="M140 42v19m80-19v19" />
          <text className="planner-onboarding-art-year" x="180" y="75" textAnchor="middle">YOUR YEAR</text>
          <path className="planner-onboarding-art-checks" d="m126 111 5 5 9-10m12 7h69m-95 26 5 5 9-10m12 7h69m-95 26 5 5 9-10m12 7h48" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-one" cx="82" cy="154" r="6" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-two" cx="280" cy="90" r="5" />
          <path className="planner-onboarding-art-star" d="m271 175 4 9 10 1-8 7 2 10-8-5-9 5 3-10-8-7 10-1z" />
        </>
      )}
      {slide === 'growth' && (
        <>
          <path className="planner-onboarding-art-pot" d="M114 164h132l-14 43h-104z" />
          <path className="planner-onboarding-art-stem" d="M180 166v-61" />
          <path className="planner-onboarding-art-leaf planner-onboarding-leaf-left" d="M179 139c-31 1-46-15-43-42 25 1 42 14 43 42Z" />
          <path className="planner-onboarding-art-leaf planner-onboarding-leaf-right" d="M181 119c1-31 17-46 44-43-1 25-14 42-44 43Z" />
          <path className="planner-onboarding-art-vein" d="m143 103 32 31m40-49-30 31" />
          <rect className="planner-onboarding-art-step" x="80" y="178" width="19" height="30" rx="5" />
          <rect className="planner-onboarding-art-step planner-onboarding-step-tall" x="260" y="149" width="19" height="59" rx="5" />
          <path className="planner-onboarding-art-progress" d="m84 162 45-23 34 8 57-54 54-20" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-one" cx="112" cy="73" r="5" />
          <circle className="planner-onboarding-art-sparkle planner-onboarding-sparkle-two" cx="281" cy="121" r="7" />
          <path className="planner-onboarding-art-star" d="m73 115 4 9 10 1-8 7 2 10-8-5-9 5 3-10-8-7 10-1z" />
        </>
      )}
    </svg>
  );
}

function PlannerWelcomeIntro({ onLogin }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const pointerStart = useRef(null);
  const slide = PLANNER_ONBOARDING_SLIDES[activeIndex];
  const goToSlide = (index) => setActiveIndex(Math.max(0, Math.min(index, PLANNER_ONBOARDING_SLIDES.length - 1)));

  useEffect(() => {
    AOS.init({ duration: 650, easing: 'ease-out-cubic', once: false, offset: 0 });
    return () => AOS.refresh();
  }, []);

  useEffect(() => {
    AOS.refreshHard();
  }, [activeIndex]);

  const handlePointerDown = (event) => {
    pointerStart.current = event.clientX;
  };
  const handlePointerUp = (event) => {
    if (pointerStart.current === null) return;
    const distance = event.clientX - pointerStart.current;
    pointerStart.current = null;
    if (distance < -48) goToSlide(activeIndex + 1);
    if (distance > 48) goToSlide(activeIndex - 1);
  };

  return (
    <section
      className="planner-onboarding"
      aria-label="Meet your planner"
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => { pointerStart.current = null; }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') goToSlide(activeIndex + 1);
        if (event.key === 'ArrowLeft') goToSlide(activeIndex - 1);
      }}
    >
      <div className="planner-onboarding-content" key={slide.id}>
        <div className="planner-onboarding-copy">
          <p className="planner-eyebrow" data-aos="fade-down">{slide.eyebrow}</p>
          <h1 data-aos="fade-up" data-aos-delay="100">{slide.title}<span>.</span></h1>
          <p className="planner-onboarding-description" data-aos="fade-up" data-aos-delay="200">{slide.copy}</p>
          <p className="planner-onboarding-save" data-aos="fade-up" data-aos-delay="350">
            <span aria-hidden="true">✓</span>
            Once you sign in, your plan saves as you write. Come back anytime and continue where you left off.
          </p>
        </div>
        <div className="planner-onboarding-illustration" data-aos="zoom-in" data-aos-delay="200">
          <PlannerOnboardingIllustration slide={slide.id} />
        </div>
      </div>
      <div className="planner-onboarding-footer">
        <div className="planner-onboarding-progress" aria-hidden="true" data-aos="fade-up" data-aos-delay="400">
          {PLANNER_ONBOARDING_SLIDES.map((item, index) => (
            <span key={item.id} className={index === activeIndex ? 'is-active' : ''} />
          ))}
        </div>
        <span className="planner-onboarding-swipe" aria-hidden="true" data-aos="fade-up" data-aos-delay="450">SWIPE TO EXPLORE</span>
        <div className="planner-onboarding-actions">
          <button
            type="button"
            className="planner-onboarding-next"
            data-aos="fade-up"
            data-aos-delay="500"
            onClick={() => activeIndex === PLANNER_ONBOARDING_SLIDES.length - 1 ? onLogin() : goToSlide(activeIndex + 1)}
            aria-label={activeIndex === PLANNER_ONBOARDING_SLIDES.length - 1 ? 'Log in to your planner' : `Next — ${PLANNER_ONBOARDING_SLIDES[activeIndex + 1].title}`}
          >
            {activeIndex === PLANNER_ONBOARDING_SLIDES.length - 1 ? 'Login' : 'Next'}
          </button>
        </div>
      </div>
    </section>
  );
}

function PlannerPage() {
  const [session, setSession] = useState(null);
  const [authSessionReady, setAuthSessionReady] = useState(isSupabaseStub);
  const [plannerIntroVisible, setPlannerIntroVisible] = useState(true);
  const [plannerGuideStage, setPlannerGuideStage] = useState('closed');
  const [mentorTipIndex, setMentorTipIndex] = useState(0);
  const [notificationPromptOpen, setNotificationPromptOpen] = useState(false);
  const updateSession = useCallback((nextSession) => {
    setSession(nextSession);
    if (nextSession) setPlannerIntroVisible(false);
    else {
      setPlannerGuideStage('closed');
      setNotificationPromptOpen(false);
    }
  }, []);
  const [planner, setPlanner] = useState(EMPTY_PLANNER);
  const [selectedYear, setSelectedYear] = useState(() => getPlannerLaunchState().year || DEFAULT_PLAN_YEAR);
  const [memoryVerse, setMemoryVerse] = useState(null);
  const [memoryVerseLoading, setMemoryVerseLoading] = useState(true);
  const [memoryVerseError, setMemoryVerseError] = useState("");
  const [memoryVerseRetry, setMemoryVerseRetry] = useState(0);
  const [availableYears, setAvailableYears] = useState([]);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const [yearDraft, setYearDraft] = useState(String(DEFAULT_PLAN_YEAR));
  const [dialog, setDialog] = useState(null);
  const [activeTab, setActiveTab] = useState(() => getPlannerLaunchState().step || 'life');
  const [moreSection, setMoreSection] = useState('home');
  const [yearHistory, setYearHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [lifeSetupSaved, setLifeSetupSaved] = useState(false);
  const [editingLife, setEditingLife] = useState(false);
  const [lifeSaveWasUpdate, setLifeSaveWasUpdate] = useState(false);
  const [lifeSaveRequested, setLifeSaveRequested] = useState(false);
  const [successStep, setSuccessStep] = useState('');
  const [successWasUpdate, setSuccessWasUpdate] = useState(false);
  const [yearSetupSaved, setYearSetupSaved] = useState(false);
  const [editingYear, setEditingYear] = useState(false);
  const [yearSaveWasUpdate, setYearSaveWasUpdate] = useState(false);
  const [yearSaveRequested, setYearSaveRequested] = useState(false);
  const [editingGrowth, setEditingGrowth] = useState(false);
  const [growthSaveWasUpdate, setGrowthSaveWasUpdate] = useState(false);
  const [growthSaveRequested, setGrowthSaveRequested] = useState(false);
  const [draftSaveBusy, setDraftSaveBusy] = useState(false);
  const [profilePhotoBusy, setProfilePhotoBusy] = useState(false);
  const [profilePhotoError, setProfilePhotoError] = useState('');
  const [passwordDraft, setPasswordDraft] = useState({ password: '', confirmation: '' });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [authMode, setAuthMode] = useState('signup');
  const [headerMenu, setHeaderMenu] = useState(null);
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(() => {
    if (typeof window === 'undefined') return '';
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const oauthError = searchParams.get('error_description')
      || searchParams.get('error')
      || hashParams.get('error_description')
      || hashParams.get('error');
    return oauthError ? `Google sign-in failed: ${oauthError}` : '';
  });
  const [authNotice, setAuthNotice] = useState('');
  const [dataReady, setDataReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState('Sign in to sync your planner');
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installHelp, setInstallHelp] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [isInstalled, setIsInstalled] = useState(isPlannerInstalled);
  const [showInstallNudge, setShowInstallNudge] = useState(() => !isPlannerInstalled());
  const [pushStatus, setPushStatus] = useState('checking');
  const [pushSupported, setPushSupported] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState('');
  const [pushMessage, setPushMessage] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [shopBooks, setShopBooks] = useState([]);
  const [shopBooksLoading, setShopBooksLoading] = useState(true);
  const [shopBooksError, setShopBooksError] = useState('');
  const [shopBooksReload, setShopBooksReload] = useState(0);
  const [activeShopBookIndex, setActiveShopBookIndex] = useState(0);
  const [shopBooksPaused, setShopBooksPaused] = useState(false);
  const [appRefreshState, setAppRefreshState] = useState('idle');
  const [appRefreshError, setAppRefreshError] = useState('');
  const [retryLoad, setRetryLoad] = useState(0);
  const [retrySave, setRetrySave] = useState(0);
  const [loadedPlanKey, setLoadedPlanKey] = useState(null);
  const saveQueue = useRef(Promise.resolve());
  const saveSequence = useRef(0);
  const notificationSequence = useRef(0);
  const yearMenuRef = useRef(null);
  const headerMenuRef = useRef(null);
  const profilePhotoInputRef = useRef(null);
  const mentorDeepLinkHandledRef = useRef(false);

  const queueNotification = useCallback((key, title, message, tone = 'success') => {
    const now = Date.now();
    const notificationId = `${now}-${notificationSequence.current++}`;
    setNotifications((current) => {
      const recent = current.find((item) => (
        item.key === key && (key.startsWith('saved-') || now - item.updatedAt < 60_000)
      ));
      if (recent) {
        return current.map((item) => (
          item.id === recent.id ? { ...item, message, updatedAt: now } : item
        ));
      }
      return [{
        id: notificationId,
        key,
        title,
        message,
        tone,
        createdAt: now,
        updatedAt: now,
        read: false
      }, ...current].slice(0, 12);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const loadMemoryVerse = async () => {
      setMemoryVerseLoading(true);
      setMemoryVerseError("");
      setMemoryVerse(null);
      try {
        const response = await fetch(`${plannerMemoryVerseApiUrl}?year=${encodeURIComponent(selectedYear)}`);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not load this year’s memory verse.');
        if (result.verse !== null && (
          !result.verse
          || typeof result.verse.reference !== 'string'
          || typeof result.verse.text !== 'string'
        )) {
          throw new Error('This year’s memory verse was returned in an invalid format.');
        }
        if (active) setMemoryVerse(result.verse);
      } catch (error) {
        console.error(`Could not load the ${selectedYear} planner memory verse:`, error);
        if (active) setMemoryVerseError(error?.message || 'Could not load this year’s memory verse.');
      } finally {
        if (active) setMemoryVerseLoading(false);
      }
    };
    loadMemoryVerse();
    return () => { active = false; };
  }, [memoryVerseRetry, selectedYear]);

  useEffect(() => {
    const captureInstallPrompt = (event) => {
      event.preventDefault();
      if (isPlannerInstalled()) {
        setIsInstalled(true);
        setShowInstallNudge(false);
        return;
      }
      setInstallPrompt(event);
      setInstallHelp(false);
      setShowInstallNudge(true);
    };
    const installed = () => {
      rememberPlannerInstalled();
      setIsInstalled(true);
      setInstallPrompt(null);
      setInstallHelp(false);
      setShowInstallNudge(false);
    };
    const displayMode = window.matchMedia?.('(display-mode: standalone)');
    const displayModeChanged = () => {
      if (!isPlannerInstalled()) return;
      rememberPlannerInstalled();
      setIsInstalled(true);
      setShowInstallNudge(false);
    };
    window.addEventListener('beforeinstallprompt', captureInstallPrompt);
    window.addEventListener('appinstalled', installed);
    displayMode?.addEventListener?.('change', displayModeChanged);
    if (window.matchMedia?.('(display-mode: standalone)').matches === true || window.navigator.standalone === true) {
      rememberPlannerInstalled();
    }

    if (window.location.pathname === '/planner') {
      window.history.replaceState(
        window.history.state,
        '',
        `/planner/${window.location.search}${window.location.hash}`,
      );
    }
    const existingManifestLink = document.querySelector('link[rel="manifest"]');
    const manifestLink = existingManifestLink || document.createElement('link');
    const previousManifestHref = existingManifestLink?.getAttribute('href');
    manifestLink.rel = 'manifest';
    manifestLink.href = '/planner/manifest.webmanifest';
    if (!existingManifestLink) document.head.appendChild(manifestLink);
    const existingAppleTouchIcon = document.querySelector('link[rel="apple-touch-icon"]');
    const appleTouchIcon = existingAppleTouchIcon || document.createElement('link');
    const previousAppleTouchIconHref = existingAppleTouchIcon?.getAttribute('href');
    appleTouchIcon.rel = 'apple-touch-icon';
    appleTouchIcon.href = '/planner/icon-192.png';
    if (!existingAppleTouchIcon) document.head.appendChild(appleTouchIcon);
    const existingThemeColor = document.querySelector('meta[name="theme-color"]');
    const themeColor = existingThemeColor || document.createElement('meta');
    const previousThemeColor = existingThemeColor?.getAttribute('content');
    themeColor.name = 'theme-color';
    themeColor.content = '#143f32';
    if (!existingThemeColor) document.head.appendChild(themeColor);
    const previousTitle = document.title;
    document.title = 'My Growth Planner | PAZ Thriving Tribe';

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/planner/service-worker.js', { scope: '/planner/' })
        .catch((error) => console.error('Planner offline support could not be enabled.', error));
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', captureInstallPrompt);
      window.removeEventListener('appinstalled', installed);
      displayMode?.removeEventListener?.('change', displayModeChanged);
      if (existingManifestLink) {
        if (previousManifestHref === null) manifestLink.removeAttribute('href');
        else manifestLink.setAttribute('href', previousManifestHref);
      } else {
        manifestLink.remove();
      }
      if (existingAppleTouchIcon) {
        if (previousAppleTouchIconHref === null) appleTouchIcon.removeAttribute('href');
        else appleTouchIcon.setAttribute('href', previousAppleTouchIconHref);
      } else {
        appleTouchIcon.remove();
      }
      if (existingThemeColor) {
        if (previousThemeColor === null) themeColor.removeAttribute('content');
        else themeColor.setAttribute('content', previousThemeColor);
      } else {
        themeColor.remove();
      }
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadShopBooks = async () => {
      setShopBooksLoading(true);
      setShopBooksError('');
      try {
        if (!isOnline) throw new Error('Connect to the internet to load PAZ Shop books.');
        const response = await fetch('/api/store-products-public', { cache: 'no-store' });
        let payload;
        try {
          payload = await response.json();
        } catch {
          throw new Error('The PAZ Shop catalogue returned an unreadable response.');
        }
        if (!response.ok) throw new Error(payload.error || `PAZ Shop returned ${response.status}.`);
        if (!Array.isArray(payload.data)) throw new Error('The PAZ Shop catalogue is unavailable.');

        const books = payload.data
          .filter(isPublicShopBook)
          .map((book, index) => ({
            ...book,
            id: book.id || book.product_id || `paz-shop-book-${index}`,
            title: book.title || book.name || 'Untitled book'
          }));
        if (active) setShopBooks(books);
      } catch (error) {
        if (active) setShopBooksError(error?.message || 'PAZ Shop books could not be loaded.');
      } finally {
        if (active) setShopBooksLoading(false);
      }
    };

    void loadShopBooks();
    return () => { active = false; };
  }, [isOnline, shopBooksReload]);

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (!yearMenuRef.current?.contains(event.target)) setYearMenuOpen(false);
      if (!headerMenuRef.current?.contains(event.target)) setHeaderMenu(null);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setYearMenuOpen(false);
        setHeaderMenu(null);
        setDialog(null);
        setInstallHelp(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSaveStatus('Reconnecting to your planner…');
      queueNotification('connection-online', 'You’re back online', 'Your planner can sync again.');
      setRetryLoad((current) => current + 1);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setDataReady(false);
      setSaveStatus('Offline — planner changes are not syncing');
      queueNotification('connection-offline', 'You’re offline', 'Reconnect to sync your planner changes.', 'warning');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (!navigator.onLine) {
      queueNotification('connection-offline', 'You’re offline', 'Reconnect to sync your planner changes.', 'warning');
    }
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [queueNotification]);

  useEffect(() => {
    if (isSupabaseStub) return undefined;
    let active = true;
    const { data: { subscription } } = plannerSupabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        updateSession(nextSession);
        setDataReady(false);
        setAuthSessionReady(true);
      }
      const pendingWelcome = getPendingAccountWelcome();
      const pendingMatchesUser = pendingWelcome
        && (!pendingWelcome.userId || pendingWelcome.userId === nextSession?.user?.id);
      const accountWelcomePending = nextSession?.user?.user_metadata?.planner_welcome_pending === true;
      if (
        !active
        || !nextSession?.user?.id
        || (!pendingMatchesUser && !accountWelcomePending)
      ) return;
      void requestPlannerAccountWelcome(
        nextSession.user.id,
        Number(pendingWelcome?.year) || DEFAULT_PLAN_YEAR,
        nextSession.access_token
      )
        .then(() => clearPendingAccountWelcome())
        .catch((error) => {
          console.error('Planner account welcome email retry failed:', error);
          if (active) setAuthNotice('Your account is ready, but the welcome email could not be sent yet. Please try again later.');
        });
    });
    plannerSupabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setAuthError(error.message);
      updateSession(data?.session || null);
      setAuthSessionReady(true);
    }).catch((error) => {
      if (active) {
        setAuthError(error?.message || 'Unable to check your sign-in status.');
        setAuthSessionReady(true);
      }
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [updateSession]);

  useEffect(() => {
    let active = true;
    const checkDeviceNotifications = async () => {
      await Promise.resolve();
      if (!active) return;
      if (!session?.access_token) {
        setPushStatus('signed-out');
        setPushSupported(false);
        setPushPublicKey('');
        setPushMessage('');
        return;
      }
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setPushStatus('unsupported');
        setPushSupported(false);
        setPushMessage('This browser does not support device notifications.');
        return;
      }

      setPushStatus('checking');
      setPushSupported(true);
      setPushMessage('');
      try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        const endpoint = subscription?.endpoint;
        const query = endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : '';
        const response = await fetch(`${plannerPushApiUrl}${query}`, {
          headers: { Authorization: `Bearer ${session.access_token}` }
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not check device notification settings.');
        if (active) {
          setPushPublicKey(result.publicKey || '');
          setPushStatus(result.subscribed ? 'enabled' : 'disabled');
        }
      } catch (error) {
        if (active) {
          console.error('Could not check planner device notifications:', error);
          setPushStatus('error');
          setPushMessage(error?.message || 'Could not check device notification settings.');
        }
      }
    };
    checkDeviceNotifications();
    return () => { active = false; };
  }, [session?.access_token]);

  const userId = session?.user?.id;
  const plannerKey = userId ? `${userId}:${selectedYear}` : null;
  const availableYearKey = availableYears.join(',');
  const plannerGuideStep = dataReady ? getNextPlannerGuideStep(planner) : null;
  useEffect(() => {
    if (!userId || !dataReady || loadedPlanKey !== plannerKey) {
      return undefined;
    }

    const launchStep = getPlannerLaunchState().step;
    if (launchStep && !mentorDeepLinkHandledRef.current) {
      mentorDeepLinkHandledRef.current = true;
      const params = new URLSearchParams(window.location.search);
      params.delete('mentorStep');
      const query = params.toString();
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
      setActiveTab(launchStep);
      setMoreSection('home');
      if (plannerGuideStep) {
        const robotTimer = window.setTimeout(() => {
          savePlannerPreference(PLANNER_GUIDE_SEEN_KEY_PREFIX, userId);
          setPlannerGuideStage('robot');
        }, 0);
        return () => {
          window.clearTimeout(robotTimer);
        };
      }
    }

    if (!plannerGuideStep) {
      return undefined;
    }
    if (readPlannerPreference(PLANNER_GUIDE_SEEN_KEY_PREFIX, userId)) return undefined;

    const robotTimer = window.setTimeout(() => {
      savePlannerPreference(PLANNER_GUIDE_SEEN_KEY_PREFIX, userId);
      setPlannerGuideStage('robot');
    }, 4000);
    return () => window.clearTimeout(robotTimer);
  }, [userId, dataReady, loadedPlanKey, plannerKey, plannerGuideStep]);

  useEffect(() => {
    if (!session?.user?.id || !dataReady || !plannerGuideStep || plannerGuideStage === 'guide') return undefined;
    const tipTimer = window.setInterval(() => {
      setMentorTipIndex((current) => (current + 1) % PLANNER_MENTOR_TIPS.length);
    }, 7000);
    return () => window.clearInterval(tipTimer);
  }, [session?.user?.id, dataReady, plannerGuideStep, plannerGuideStage]);

  useEffect(() => {
    if (!userId || !session?.access_token || !isOnline) return undefined;
    let active = true;
    const loadYears = async () => {
      try {
        const response = await fetchPlannerData(plannerApiUrl, session.access_token);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Planner service returned ${response.status}.`);
        const years = [...new Set((Array.isArray(result.years) ? result.years : [])
          .map(Number)
          .filter((year) => Number.isInteger(year) && year >= 1900 && year <= 2100))]
          .sort((left, right) => right - left);
        if (active) {
          setAvailableYears(years);
          if (years.length) setSelectedYear((current) => years.includes(current) ? current : DEFAULT_PLAN_YEAR);
        }
      } catch (error) {
        if (active) {
          console.error('Could not list planner years:', error);
          const message = error instanceof Error ? error.message : 'Could not load your annual plans right now. Please try again.';
          setAuthError(message);
          queueNotification(`years-error-${userId}`, 'Plans could not load', message, 'warning');
        }
      }
    };
    loadYears();
    return () => { active = false; };
  }, [userId, session?.access_token, isOnline, retryLoad, queueNotification]);

  useEffect(() => {
    if (activeTab !== 'more' || moreSection !== 'history' || !userId || !session?.access_token) return undefined;
    if (!isOnline) return undefined;

    const years = availableYearKey ? availableYearKey.split(',').map(Number) : [];
    if (!years.length) return undefined;

    let active = true;
    const loadHistory = async () => {
      if (!active) return;
      setYearHistory([]);
      setHistoryLoading(true);
      setHistoryError('');
      const plans = [];
      try {
        for (const year of years) {
          if (!active) return;
          const response = await fetchPlannerData(`${plannerApiUrl}?year=${year}`, session.access_token);
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || `Planner service returned ${response.status}.`);
          if (result.planner) plans.push({ year, planner: normalizePlanner(result.planner) });
        }
        if (active) setYearHistory(plans);
      } catch (error) {
        if (active) {
          setYearHistory([]);
          console.error('Could not load planner history:', error);
          setHistoryError('Could not load your year-by-year progress right now. Please try again.');
          queueNotification('history-error', 'Year-by-year plans could not load', 'Please try again in a moment.', 'warning');
        }
      } finally {
        if (active) setHistoryLoading(false);
      }
    };
    Promise.resolve().then(loadHistory);
    return () => { active = false; };
  }, [activeTab, moreSection, userId, session?.access_token, isOnline, availableYearKey, historyRefresh, queueNotification]);

  useEffect(() => {
    if (!userId || !session?.access_token || !isOnline) return undefined;
    let active = true;
    const loadPlanner = async () => {
      setSaveStatus('Loading your planner…');
      setLifeSetupSaved(false);
      setEditingLife(false);
      setEditingYear(false);
      setEditingGrowth(false);
      setYearSetupSaved(false);
      setLifeSetupSaved(false);
      try {
        const response = await fetchPlannerData(`${plannerApiUrl}?year=${selectedYear}`, session.access_token);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Planner service returned ${response.status}.`);
        if (active) {
          const loadedPlanner = result.planner
            ? normalizePlanner(result.planner)
            : normalizePlanner({
              ...EMPTY_PLANNER,
              name: session.user.user_metadata?.full_name || ''
            });
          setPlanner(loadedPlanner);
          setLifeSetupSaved(result.planner?.lifeSetupComplete === true);
          setYearSetupSaved(hasActionableGoal(loadedPlanner));
          setLifeSetupSaved(result.planner?.lifeSetupComplete === true);
          setLoadedPlanKey(plannerKey);
          setDataReady(true);
          setSaveStatus(result.planner ? `Loaded your ${selectedYear} plan` : `Your ${selectedYear} plan is ready`);
          setAuthError('');
        }
      } catch (error) {
        if (active) {
          setLoadedPlanKey(null);
          setDataReady(false);
          setLifeSetupSaved(false);
          setYearSetupSaved(false);
          setLifeSetupSaved(false);
          console.error('Could not load planner:', error);
          setSaveStatus('Your planner needs attention');
          const message = error instanceof Error ? error.message : 'Could not load your planner right now. Please try again.';
          setAuthError(message);
          queueNotification(`load-error-${selectedYear}`, 'Your plan could not load', message, 'warning');
        }
      }
    };
    loadPlanner();
    return () => { active = false; };
  }, [userId, session?.access_token, session?.user?.user_metadata?.full_name, selectedYear, plannerKey, isOnline, retryLoad, queueNotification]);

  useEffect(() => {
    if (!userId || !session?.access_token || !dataReady || loadedPlanKey !== plannerKey || !isOnline) return undefined;
    const sequence = ++saveSequence.current;
    const timeout = window.setTimeout(() => {
      setSaveStatus('Saving your plan…');
      saveQueue.current = saveQueue.current.catch(() => {}).then(async () => {
        try {
          const response = await fetchPlannerData(plannerApiUrl, session.access_token, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ year: selectedYear, planner })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || `Planner service returned ${response.status}.`);
          if (sequence === saveSequence.current) {
            setAvailableYears((years) => [...new Set([...years, selectedYear])].sort((left, right) => right - left));
            setSaveStatus(result.welcomeEmailWarning
              ? `Saved your ${selectedYear} plan; email needs attention`
              : `Saved your ${selectedYear} plan`);
            queueNotification(`saved-${selectedYear}`, 'Plan saved', `Your ${selectedYear} plan is up to date.`);
            setHistoryRefresh((current) => current + 1);
            setAuthError(result.welcomeEmailWarning || '');
            setLifeSetupSaved(Boolean(planner.lifeSetupComplete));
            setYearSetupSaved(hasActionableGoal(planner));
            if (lifeSaveRequested && planner.lifeSetupComplete) {
              setSuccessStep('life');
              setLifeSaveRequested(false);
              setEditingLife(false);
              setLifeSaveWasUpdate(false);
            }
            if (yearSaveRequested && hasActionableGoal(planner)) {
              setYearSaveRequested(false);
              setSuccessStep('year');
              setEditingYear(false);
              setYearSaveWasUpdate(false);
            }
            if (growthSaveRequested) {
              setGrowthSaveRequested(false);
              setSuccessStep('growth');
              setEditingGrowth(false);
              setGrowthSaveWasUpdate(false);
            }
          }
        } catch (error) {
          if (sequence === saveSequence.current) {
            console.error('Could not save planner:', error);
            setSaveStatus('Your changes need attention');
            setAuthError('Could not save your planner right now. Please try again.');
            queueNotification(`save-error-${selectedYear}`, 'Your changes could not save', 'Please retry saving your plan.', 'warning');
            if (lifeSaveRequested) {
              setLifeSaveRequested(false);
              if (!lifeSaveWasUpdate) {
                setLifeSetupSaved(false);
                setPlanner((current) => ({ ...current, lifeSetupComplete: false }));
              }
              setLifeSaveWasUpdate(false);
            }
            if (yearSaveRequested) {
              setYearSaveRequested(false);
              if (!yearSaveWasUpdate) setPlanner((current) => ({ ...current, yearSetupComplete: false }));
              setYearSaveWasUpdate(false);
            }
            if (growthSaveRequested) {
              setGrowthSaveRequested(false);
              if (!growthSaveWasUpdate) setPlanner((current) => ({ ...current, growthSetupComplete: false }));
              setGrowthSaveWasUpdate(false);
            }
          }
        }
      });
    }, lifeSaveRequested || yearSaveRequested || growthSaveRequested ? 0 : 900);
    return () => window.clearTimeout(timeout);
  }, [planner, userId, session?.access_token, dataReady, loadedPlanKey, plannerKey, selectedYear, isOnline, retrySave, queueNotification, lifeSaveRequested, lifeSaveWasUpdate, yearSaveRequested, yearSaveWasUpdate, growthSaveRequested, growthSaveWasUpdate]);

  const progress = useMemo(() => measurePlannerProgress(planner), [planner]);
  const lifeComplete = progress.life.completed === progress.life.total;
  const canOpenCurrentYear = Boolean(planner.lifeSetupComplete && lifeSetupSaved && lifeComplete);
  const canOpenGrowth = Boolean(canOpenCurrentYear && yearSetupSaved && hasActionableGoal(planner));
  const saveLaterDisabled = !dataReady || !isOnline || draftSaveBusy
    || lifeSaveRequested || yearSaveRequested || growthSaveRequested;

  const updatePlanner = useCallback((key, value) => {
    setPlanner((current) => ({ ...current, [key]: value }));
  }, []);
  const savePlannerSignature = (signature) => {
    setPlanner((current) => ({
      ...current,
      signature,
      signedDate: signature ? new Date().toISOString() : ''
    }));
  };
  const updateArrayValue = (key, index, value) => {
    setPlanner((current) => {
      const next = [...current[key]];
      next[index] = value;
      return { ...current, [key]: next };
    });
  };
  const updateGoal = (index, key, value) => {
    setPlanner((current) => ({
      ...current,
      goals: current.goals.map((goal, goalIndex) => goalIndex === index ? { ...goal, [key]: value } : goal)
    }));
  };
  const addGoal = () => {
    setPlanner((current) => ({ ...current, goals: [...current.goals, createPlannerGoal()] }));
  };
  const saveMyLife = () => {
    if (!lifeComplete || !dataReady || !isOnline || lifeSaveRequested) return;
    const isUpdate = lifeSetupSaved && planner.lifeSetupComplete;
    setAuthError('');
    setSuccessStep('');
    setLifeSaveWasUpdate(isUpdate);
    setSuccessWasUpdate(isUpdate);
    setEditingLife(true);
    setLifeSaveRequested(true);
    setPlanner((current) => ({
      ...current,
      lifeSetupComplete: true,
      word: String(current.theme ?? '').trim() ? current.theme : current.word
    }));
  };
  const saveCurrentYear = () => {
    if (!canOpenCurrentYear || !hasActionableGoal(planner) || !dataReady || !isOnline || yearSaveRequested) return;
    const isUpdate = planner.yearSetupComplete;
    setAuthError('');
    setSuccessStep('');
    setYearSaveWasUpdate(isUpdate);
    setSuccessWasUpdate(isUpdate);
    setEditingYear(true);
    setYearSaveRequested(true);
    setPlanner((current) => ({ ...current, yearSetupComplete: true }));
  };
  const saveMyGrowth = () => {
    if (!canOpenGrowth || !dataReady || !isOnline || growthSaveRequested) return;
    const isUpdate = planner.growthSetupComplete;
    setAuthError('');
    setSuccessStep('');
    setGrowthSaveWasUpdate(isUpdate);
    setSuccessWasUpdate(isUpdate);
    setEditingGrowth(true);
    setGrowthSaveRequested(true);
    setPlanner((current) => ({ ...current, growthSetupComplete: true }));
  };
  const saveAndContinueLater = async () => {
    if (saveLaterDisabled || !session?.access_token) return;
    const year = selectedYear;
    const draft = planner;
    setDraftSaveBusy(true);
    setAuthError('');
    setSaveStatus(`Saving your ${year} draft…`);

    const saveRequest = saveQueue.current.catch(() => {}).then(async () => {
      const response = await fetchPlannerData(plannerApiUrl, session.access_token, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, planner: draft })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Planner service returned ${response.status}.`);
      return result;
    });
    saveQueue.current = saveRequest;

    try {
      const result = await saveRequest;
      setAvailableYears((years) => [...new Set([...years, year])].sort((left, right) => right - left));
      setLifeSetupSaved(Boolean(draft.lifeSetupComplete));
      setYearSetupSaved(hasActionableGoal(draft));
      setSaveStatus(result.welcomeEmailWarning
        ? `Saved your ${year} draft; email needs attention`
        : `Saved your ${year} draft`);
      queueNotification(
        `draft-saved-${year}`,
        'Draft saved',
        result.welcomeEmailWarning
          ? `Your ${year} answers are saved. ${result.welcomeEmailWarning}`
          : `Your ${year} answers are saved. You can return anytime and continue where you left off.`,
        result.welcomeEmailWarning ? 'warning' : 'success'
      );
      setHistoryRefresh((current) => current + 1);
      setAuthError(result.welcomeEmailWarning || '');
      if (selectedYear === year) {
        setMoreSection('history');
        setActiveTab('more');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (error) {
      console.error('Could not save planner draft:', error);
      setSaveStatus('Your changes need attention');
      setAuthError(error?.message
        ? `Could not save your draft: ${error.message}`
        : 'Could not save your draft. Please try again.');
      queueNotification(
        `draft-save-error-${year}`,
        'Draft could not be saved',
        'Your answers are still on this screen. Please try saving again.',
        'warning'
      );
    } finally {
      setDraftSaveBusy(false);
    }
  };
  const selectAnnualPlan = (year) => {
    setYearMenuOpen(false);
    setAuthError('');
    setSuccessStep('');
    if (year === selectedYear) return;
    setLifeSetupSaved(false);
    setEditingLife(false);
    setEditingYear(false);
    setEditingGrowth(false);
    setDataReady(false);
    setActiveTab('life');
    setSelectedYear(year);
  };
  const openHistoricalPlan = (year, tab = 'life') => {
    setYearMenuOpen(false);
    setAuthError('');
    setMoreSection('home');
    setSuccessStep('');
    setEditingLife(false);
    setEditingYear(false);
    setEditingGrowth(false);
    setActiveTab(tab);
    if (year !== selectedYear) {
      setLifeSetupSaved(false);
      setDataReady(false);
      setSelectedYear(year);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const openMoreSection = (section) => {
    setMoreSection(section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const openSettings = () => {
    setHeaderMenu(null);
    setActiveTab('more');
    openMoreSection('settings');
  };
  const openPasswordDialog = () => {
    setPasswordDraft({ password: '', confirmation: '' });
    setPasswordError('');
    setPasswordSuccess('');
    setDialog({ type: 'changePassword' });
  };
  const startAnnualPlan = (event) => {
    event.preventDefault();
    setAuthError('');
    setSuccessStep('');
    const year = Number(yearDraft);
    if (!Number.isInteger(year) || year < 1900 || year > 2100) {
      setAuthError('Choose a year between 1900 and 2100.');
      return;
    }
    if (year === selectedYear) {
      setDialog(null);
      return;
    }
    setAuthError('');
    setYearDraft(String(year));
    setAvailableYears((years) => [...new Set([...years, year])].sort((left, right) => right - left));
    setLifeSetupSaved(false);
    setEditingLife(false);
    setEditingYear(false);
    setEditingGrowth(false);
    setDataReady(false);
    setActiveTab('life');
    setSelectedYear(year);
    setDialog(null);
  };
  const openNewPlanDialog = () => {
    setYearDraft(String(Math.max(new Date().getFullYear() + 1, selectedYear + 1)));
    setAuthError('');
    setYearMenuOpen(false);
    setDialog({ type: 'newYear' });
  };
  const removeGoal = () => {
    if (dialog?.type !== 'removeGoal') return;
    setPlanner((current) => ({
      ...current,
      goals: current.goals.filter((_, index) => index !== dialog.index)
    }));
    setDialog(null);
  };

  const submitAuth = async (event) => {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');
    if (isSupabaseStub) {
      setAuthError('Accounts are not available yet. Add the Supabase URL and anon key to the Render environment first.');
      return;
    }
    if (authMode === 'signup' && authPassword.length < 12) {
      setAuthError('Choose a password with at least 12 characters.');
      return;
    }
    setAuthBusy(true);
    try {
      if (authMode === 'signup') {
        const { data, error } = await plannerSupabase.auth.signUp({
          email: authEmail.trim().toLowerCase(),
          password: authPassword,
          options: {
            emailRedirectTo: `${window.location.origin}/planner/`,
            data: {
              full_name: authName.trim(),
              app_source: 'paz-personal-planner',
              planner_welcome_pending: true
            }
          }
        });
        if (error) throw error;
        let welcomeEmailPending = false;
        if (data.user?.id) {
          savePendingAccountWelcome({ userId: data.user.id, year: DEFAULT_PLAN_YEAR, provider: 'email' });
          if (data.session?.access_token) {
            try {
              await requestPlannerAccountWelcome(data.user.id, DEFAULT_PLAN_YEAR, data.session.access_token);
              clearPendingAccountWelcome();
            } catch (welcomeError) {
              welcomeEmailPending = true;
              console.error('Planner account welcome email could not be sent:', welcomeError);
            }
          }
        }
        if (data.session) {
          updateSession(data.session);
          setAuthNotice(welcomeEmailPending
            ? 'Your planner account is ready, but the welcome email could not be sent yet.'
            : 'Your planner account is ready.');
        } else {
          setAuthMode('login');
          setAuthNotice(welcomeEmailPending
            ? 'Account created. Check your email to confirm your address, then sign in. We could not send the planner welcome email yet.'
            : 'Account created. Check your email to confirm your address, then sign in. We’ll send your planner welcome email after you sign in.');
        }
      } else {
        const { data, error } = await plannerSupabase.auth.signInWithPassword({
          email: authEmail.trim().toLowerCase(),
          password: authPassword
        });
        if (error) throw error;
        if (!data.session) throw new Error('Sign-in did not return an active session. Please try again.');
        updateSession(data.session);
      }
      setAuthPassword('');
    } catch (error) {
      setAuthError(error?.message || 'Unable to complete sign-in. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    setAuthError('');
    setAuthNotice('');
    if (isSupabaseStub) {
      setAuthError('Google sign-in is unavailable until Supabase is configured.');
      return;
    }
    setAuthBusy(true);
    savePendingAccountWelcome({ year: DEFAULT_PLAN_YEAR, provider: 'google' });
    try {
      window.localStorage.setItem('paz-oauth-pwa-scope', 'planner');
    } catch (error) {
      console.error('Could not save the PAZ Planner OAuth scope:', error);
    }
    const useDesktopPwaExternalWindow = isPlannerInstalled();
    const oauthWindow = useDesktopPwaExternalWindow
      ? window.open('about:blank', '_blank', 'popup=yes,width=520,height=720,left=120,top=80')
      : null;
    try {
      const launchState = getPlannerLaunchState();
      const redirectUrl = new URL('/?oauth_scope=planner', window.location.origin);
      if (launchState.year) redirectUrl.searchParams.set('year', String(launchState.year));
      if (launchState.step) redirectUrl.searchParams.set('mentorStep', launchState.step);
      const { data, error } = await plannerSupabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl.toString(),
          skipBrowserRedirect: true
        }
      });
      if (error) throw error;
      if (data?.url && oauthWindow) {
        oauthWindow.location.replace(data.url);
      } else if (data?.url && useDesktopPwaExternalWindow) {
        window.location.assign(data.url);
      } else if (data?.url) window.location.assign(data.url);
      else throw new Error('Google sign-in could not be started.');
    } catch (error) {
      try {
        window.localStorage.removeItem('paz-oauth-pwa-scope');
      } catch (storageError) {
        console.error('Could not clear the PAZ Planner OAuth scope:', storageError);
      }
      clearPendingAccountWelcome();
      setAuthError(error?.message || 'Unable to start Google sign-in.');
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    if (!session?.user?.id || !window.opener) return;
    const callbackUrl = new URL(window.location.href);
    if (!callbackUrl.searchParams.has('code') && !callbackUrl.searchParams.has('error')) return;
    try {
      window.opener.postMessage({
        type: 'paz-planner-oauth-success',
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token
        }
      }, window.location.origin);
    } catch (error) {
      console.error('Could not return the Planner Google sign-in result:', error);
      return;
    }
    window.close();
  }, [session?.user?.id]);

  const updateProfilePhoto = async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setProfilePhotoError('');
    if (!session?.user?.id) {
      setProfilePhotoError('Sign in before changing your profile photo.');
      input.value = '';
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setProfilePhotoError('Choose a JPG, PNG, or WebP image.');
      input.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProfilePhotoError('Choose an image smaller than 5 MB.');
      input.value = '';
      return;
    }

    setProfilePhotoBusy(true);
    try {
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
      const path = `planner-avatars/${session.user.id}/avatar.${extension}`;
      const { data: uploadData, error: uploadError } = await plannerSupabase.storage
        .from('prof-upload')
        .upload(path, file, { upsert: true, contentType: file.type, cacheControl: '3600' });
      if (uploadError) throw new Error(`Could not upload your profile photo: ${uploadError.message}`);

      const { data: publicUrlData } = plannerSupabase.storage
        .from('prof-upload')
        .getPublicUrl(uploadData?.path || path);
      if (!publicUrlData?.publicUrl) throw new Error('Your profile photo was uploaded but its URL could not be created.');
      const avatarUrl = `${publicUrlData.publicUrl}?v=${Date.now()}`;
      const { data: userData, error: userError } = await plannerSupabase.auth.updateUser({
        data: { ...session.user.user_metadata, avatar_url: avatarUrl }
      });
      if (userError) throw new Error(`Could not save your profile photo: ${userError.message}`);
      if (!userData?.user) throw new Error('Your profile photo could not be saved to your account.');
      setSession((current) => current ? { ...current, user: userData.user } : current);
    } catch (error) {
      setProfilePhotoError(error?.message || 'Could not update your profile photo. Please try again.');
    } finally {
      setProfilePhotoBusy(false);
      input.value = '';
    }
  };

  const signOut = useCallback(async (reason = 'manual') => {
    setAuthError('');
    setAuthBusy(true);
    try {
      const { error } = await plannerSupabase.auth.signOut();
      if (error) throw error;
      setSession(null);
      setPlanner(EMPTY_PLANNER);
      setLoadedPlanKey(null);
      setDataReady(false);
      setLifeSetupSaved(false);
      setEditingLife(false);
      setLifeSaveWasUpdate(false);
      setLifeSaveRequested(false);
      setSuccessStep('');
      setSuccessWasUpdate(false);
      setYearSetupSaved(false);
      setEditingYear(false);
      setYearSaveWasUpdate(false);
      setYearSaveRequested(false);
      setEditingGrowth(false);
      setGrowthSaveWasUpdate(false);
      setGrowthSaveRequested(false);
      setAvailableYears([]);
      setYearHistory([]);
      setHistoryLoading(false);
      setHistoryError('');
      setNotifications([]);
      setMoreSection('home');
      setDialog(null);
      if (reason === 'inactivity') {
        setAuthMode('login');
        setAuthNotice('For your security, you were signed out after 30 minutes of inactivity. Sign in again to continue.');
      }
    } catch (error) {
      setAuthError(`Unable to sign out: ${error?.message || 'Please try again.'}`);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!session?.user?.id || isSupabaseStub) return undefined;

    let timer;
    let lastActivityAt = Date.now();
    let lastPointerMoveAt = 0;
    let signingOut = false;

    const signOutWhenIdle = () => {
      if (signingOut) return;
      const remaining = IDLE_SIGN_OUT_MS - (Date.now() - lastActivityAt);
      if (remaining > 0) {
        timer = window.setTimeout(signOutWhenIdle, remaining);
        return;
      }
      signingOut = true;
      void signOut('inactivity');
    };
    const scheduleSignOut = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(signOutWhenIdle, Math.max(0, IDLE_SIGN_OUT_MS - (Date.now() - lastActivityAt)));
    };
    const recordActivity = () => {
      lastActivityAt = Date.now();
      scheduleSignOut();
    };
    const recordPointerMove = () => {
      const now = Date.now();
      if (now - lastPointerMoveAt < 1000) return;
      lastPointerMoveAt = now;
      recordActivity();
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) scheduleSignOut();
    };
    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'input'];

    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, { passive: true });
    });
    window.addEventListener('pointermove', recordPointerMove, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    scheduleSignOut();

    return () => {
      window.clearTimeout(timer);
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });
      window.removeEventListener('pointermove', recordPointerMove);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session?.user?.id, signOut]);

  const toggleDeviceNotifications = async () => {
    if (!session?.access_token || !pushSupported) return;
    if (pushStatus !== 'enabled' && !pushPublicKey) {
      setPushMessage('Device notifications are not configured yet. Please try again later.');
      return;
    }

    setPushBusy(true);
    setPushMessage('');
    try {
      const headers = { Authorization: `Bearer ${session.access_token}` };
      if (pushStatus !== 'enabled') {
        const permissionPromise = Notification.permission === 'granted'
          ? Promise.resolve('granted')
          : Notification.requestPermission();
        const permission = await permissionPromise;
        if (permission !== 'granted') {
          throw new Error(permission === 'denied'
            ? 'Notifications are blocked. Allow them in your browser settings to turn them on.'
            : 'Notification permission was not granted.');
        }
      }

      const registration = await navigator.serviceWorker.ready;
      const currentSubscription = await registration.pushManager.getSubscription();
      if (pushStatus === 'enabled') {
        if (currentSubscription) {
          const response = await fetch(plannerPushApiUrl, {
            method: 'DELETE',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: currentSubscription.endpoint })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not turn off device notifications.');
          await currentSubscription.unsubscribe();
        }
        setPushStatus('disabled');
        setPushMessage('Device notifications are off on this device.');
        return;
      }

      const subscription = currentSubscription || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidPublicKey(pushPublicKey)
      });
      const response = await fetch(plannerPushApiUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscription: subscription.toJSON(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not enable device notifications.');
      setPushStatus('enabled');
      setPushMessage('A weekly reminder is set for Monday at 9:00 AM local time.');
    } catch (error) {
      console.error('Could not update planner device notifications:', error);
      setPushStatus('error');
      setPushMessage(error?.message || 'Could not update device notification settings.');
    } finally {
      setPushBusy(false);
    }
  };

  const openPlannerGuide = () => {
    if (!userId) return;
    savePlannerPreference(PLANNER_GUIDE_SEEN_KEY_PREFIX, userId);
    setPlannerGuideStage('guide');
  };
  const closePlannerGuide = () => {
    setPlannerGuideStage('closed');
    if (
      userId
      && pushSupported
      && pushPublicKey
      && pushStatus !== 'enabled'
      && !readPlannerPreference(PLANNER_NOTIFICATION_PROMPT_KEY_PREFIX, userId)
    ) {
      savePlannerPreference(PLANNER_NOTIFICATION_PROMPT_KEY_PREFIX, userId);
      setNotificationPromptOpen(true);
    }
  };
  const continuePlannerGuide = () => {
    if (!plannerGuideStep) return;
    setMoreSection('home');
    setActiveTab(plannerGuideStep.tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const enableNotificationsFromPrompt = async () => {
    setNotificationPromptOpen(false);
    if (pushStatus !== 'enabled') await toggleDeviceNotifications();
  };

  const updateAccountPassword = async (event) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');
    if (passwordDraft.password.length < 12) {
      setPasswordError('Choose a password with at least 12 characters.');
      return;
    }
    if (passwordDraft.password !== passwordDraft.confirmation) {
      setPasswordError('The passwords do not match.');
      return;
    }

    setPasswordBusy(true);
    try {
      const { error } = await plannerSupabase.auth.updateUser({ password: passwordDraft.password });
      if (error) throw error;
      setPasswordDraft({ password: '', confirmation: '' });
      setPasswordSuccess('Your password has been updated.');
    } catch (error) {
      setPasswordError(error?.message || 'Could not update your password. Please try again.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const installApp = async () => {
    if (installing) return;
    flushSync(() => setInstalling(true));
    setInstallHelp(false);
    try {
      if (!installPrompt) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        setInstallHelp(true);
        setShowInstallNudge(false);
        return;
      }
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      setInstallPrompt(null);
      if (outcome === 'accepted') {
        rememberPlannerInstalled();
        setIsInstalled(true);
        setInstallHelp(false);
        setShowInstallNudge(false);
      } else {
        setInstallHelp(true);
        setShowInstallNudge(false);
      }
    } catch (error) {
      console.error('Planner installation could not be started:', error);
      setInstallPrompt(null);
      setInstallHelp(true);
      setShowInstallNudge(false);
    } finally {
      setInstalling(false);
    }
  };

  const refreshPlannerApp = async () => {
    if (appRefreshState !== 'idle') return;
    if (!isOnline) {
      setAppRefreshError('Connect to the internet to check for a new planner version.');
      return;
    }

    setAppRefreshError('');
    setAppRefreshState('checking');
    try {
      if (!('serviceWorker' in navigator)) {
        window.location.reload();
        return;
      }

      const existingRegistration = await navigator.serviceWorker.getRegistration('/planner/');
      const registration = existingRegistration
        || await navigator.serviceWorker.register('/planner/service-worker.js', { scope: '/planner/' });
      if (existingRegistration) await registration.update();

      let worker = registration.installing;
      if (registration.waiting) {
        worker = registration.waiting;
        worker.postMessage({ type: 'SKIP_WAITING' });
      }
      if (worker && worker.state !== 'activated') {
        setAppRefreshState('updating');
        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => {
            worker.removeEventListener('statechange', handleStateChange);
            reject(new Error('The planner update is taking too long. Please try refreshing again.'));
          }, 10000);
          const handleStateChange = () => {
            if (worker.state === 'activated') {
              window.clearTimeout(timeout);
              worker.removeEventListener('statechange', handleStateChange);
              resolve();
            } else if (worker.state === 'redundant') {
              window.clearTimeout(timeout);
              worker.removeEventListener('statechange', handleStateChange);
              reject(new Error('The planner update could not be installed. Please try again.'));
            }
          };
          worker.addEventListener('statechange', handleStateChange);
          handleStateChange();
        });
      }

      window.location.reload();
    } catch (error) {
      console.error('Planner app refresh failed:', error);
      setAppRefreshState('idle');
      setAppRefreshError(error?.message || 'Could not check for a planner update. Please try again.');
    }
  };

  const openAuthForm = (mode) => {
    setHeaderMenu(null);
    setPlannerIntroVisible(false);
    setAuthMode(mode);
    window.requestAnimationFrame(() => {
      const authCard = document.querySelector('.planner-auth-card');
      authCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      authCard?.querySelector('input[type="email"]')?.focus({ preventScroll: true });
    });
  };

  const makeInput = (label, value, onChange, options = {}) => (
    <label key={options.key} className={`planner-field ${options.className || ''}`}>
      <span>{label}</span>
      {options.multiline
        ? <textarea value={value || ''} onChange={(event) => onChange(event.target.value)} placeholder={options.placeholder || 'Write a few honest thoughts…'} rows={options.rows || 3} />
        : <input type={options.type || 'text'} value={value || ''} onChange={(event) => onChange(event.target.value)} placeholder={options.placeholder || 'Write your answer…'} />}
    </label>
  );
  const makeSelect = (label, value, onChange, options) => (
    <label className="planner-field">
      <span>{label}</span>
      <select value={value || ''} onChange={(event) => onChange(event.target.value)} required>
        <option value="" disabled>Select one</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
  const savedValue = (value) => String(value ?? '').trim() || '—';
  const savedStatus = (value) => GOAL_STATUS_OPTIONS.find((option) => option.value === value)?.label || savedValue(value);

  const renderLife = () => {
    if (lifeSetupSaved && !editingLife && planner.lifeSetupComplete && dataReady) {
      return (
        <div className="planner-life-summary">
          <section className="planner-panel">
            <div className="planner-life-summary-header">
              <div>
                <p className="planner-eyebrow">MY LIFE · {selectedYear}</p>
                <h2>Your reflection is saved.</h2>
                <p className="planner-intro">Your saved answers are ready whenever you want to revisit them.</p>
              </div>
              <button type="button" className="planner-life-edit-button" onClick={() => setEditingLife(true)}>Edit My Life</button>
            </div>
            <dl className="planner-life-summary-profile">
              <div><dt>Your name</dt><dd>{planner.name || '—'}</dd></div>
              <div><dt>Gender</dt><dd>{planner.gender ? `${String(planner.gender).charAt(0).toUpperCase()}${String(planner.gender).slice(1)}` : '—'}</dd></div>
              <div><dt>My theme for {selectedYear}</dt><dd>{planner.theme || '—'}</dd></div>
            </dl>
          </section>

          <section className="planner-panel">
            <h3 className="planner-small-heading">My reflections</h3>
            <dl className="planner-life-summary-list">
              {LIFE_QUESTIONS.map((questionTemplate, index) => (
                <div key={questionTemplate}>
                  <dt>{formatYearText(questionTemplate, selectedYear)}</dt>
                  <dd>{planner.review[index] || '—'}</dd>
                </div>
              ))}
              <div>
                <dt>My biggest lesson from {selectedYear - 1}</dt>
                <dd>{planner.lesson || '—'}</dd>
              </div>
            </dl>
          </section>

          <section className="planner-panel planner-life-summary-two-column">
            <div>
              <h3 className="planner-small-heading">Life areas</h3>
              <ul className="planner-life-summary-ratings">
                {LIFE_AREAS.map((area, index) => (
                  <li key={area}><span>{area}</span><strong>{Number(planner.ratings[index]) || '—'}<small>/5</small></strong></li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="planner-small-heading">Areas needing attention</h3>
              <ul className="planner-life-summary-focus">
                {planner.focusAreas.map((area, index) => <li key={`${index}-${area}`}>{area || '—'}</li>)}
              </ul>
            </div>
          </section>
        </div>
      );
    }

    return (
      <>
      <section className="planner-panel">
        <div className="planner-section-heading">
          <div><p className="planner-eyebrow">LOOKING BACK</p><h2>Make room for reflection.</h2></div>
        </div>
        <p className="planner-intro">Take your time. Be honest with yourself—this is your space.</p>
        <div className="planner-field-grid">
          {makeInput('Your name', planner.name, (value) => updatePlanner('name', value))}
          {makeSelect('Gender', planner.gender, (value) => updatePlanner('gender', value), [
            { value: 'male', label: 'Male' },
            { value: 'female', label: 'Female' }
          ])}
          {makeInput(`My theme for ${selectedYear}`, planner.theme, (value) => updatePlanner('theme', value))}
        </div>
        <div className="planner-question-list">
          {LIFE_QUESTIONS.map((questionTemplate, index) => {
            const question = formatYearText(questionTemplate, selectedYear);
            return (
              <div className="planner-question" key={question}>
                {makeInput(question, planner.review[index], (value) => updateArrayValue('review', index, value), { multiline: true })}
              </div>
            );
          })}
        </div>
        {makeInput(`My biggest lesson from ${selectedYear - 1}`, planner.lesson, (value) => updatePlanner('lesson', value), { multiline: true })}
      </section>

      <section className="planner-panel">
        <div className="planner-section-heading">
          <div><p className="planner-eyebrow">TAKING STOCK</p><h2>How is life feeling?</h2></div>
        </div>
        <p className="planner-intro">Rate each area honestly. 1 needs serious improvement · 5 excellent.</p>
        <div className="planner-rating-list">
          {LIFE_AREAS.map((area, index) => (
            <div className="planner-rating-row" key={area}>
              <span>{area}</span>
              <div className="planner-rating-options" role="group" aria-label={`Rate ${area}`}>
                {[1, 2, 3, 4, 5].map((rating) => (
                  <button
                    type="button"
                    key={rating}
                    className={Number(planner.ratings[index]) === rating ? 'is-selected' : ''}
                    aria-label={`${rating} out of 5`}
                    aria-pressed={Number(planner.ratings[index]) === rating}
                    onClick={() => updateArrayValue('ratings', index, rating)}
                  >{rating}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <h3 className="planner-small-heading">Three areas that need my attention</h3>
        <div className="planner-field-grid planner-three">
          {planner.focusAreas.map((value, index) => makeInput('Area needing attention', value, (next) => updateArrayValue('focusAreas', index, next), { key: `focus-${index}` }))}
        </div>
      </section>
      <div className="planner-life-save">
        {!lifeComplete && <p>Complete every My Life field, including all ratings, to continue to Current Year.</p>}
        <button type="button" className="planner-primary-button" onClick={saveMyLife} disabled={!lifeComplete || !dataReady || !isOnline || lifeSaveRequested}>
          {lifeSaveRequested ? 'Saving your reflection…' : lifeSetupSaved ? 'Update My Life' : 'Save My Life and continue'}
        </button>
        <button type="button" className="planner-save-later-button" onClick={saveAndContinueLater} disabled={saveLaterDisabled}>
          {draftSaveBusy ? 'Saving your draft…' : 'Save and continue later'}
        </button>
      </div>
      </>
    );
  };

  const renderGrowth = () => {
    if (planner.growthSetupComplete && !editingGrowth && dataReady) {
      return (
        <div className="planner-life-summary">
          <section className="planner-panel">
            <div className="planner-life-summary-header">
              <div>
                <p className="planner-eyebrow">MY GROWTH · {selectedYear}</p>
                <h2>Your growth plan is saved.</h2>
                <p className="planner-intro">Review your milestones and reflections, or update them as you grow.</p>
              </div>
              <button type="button" className="planner-life-edit-button" onClick={() => setEditingGrowth(true)}>Edit My Growth</button>
            </div>
            <h3 className="planner-small-heading">Milestones for My Life focus areas</h3>
            <div className="planner-saved-goal-list">
              {planner.focusAreas.map((area, index) => String(area ?? '').trim() ? (
                <article className="planner-saved-goal" key={`focus-${index}`}>
                  <h4>{area}</h4>
                  <dl>
                    <div><dt>Milestone</dt><dd>{savedValue(planner.focusMilestones[index])}</dd></div>
                    <div><dt>Estimated achievement date</dt><dd>{savedValue(planner.focusMilestoneDueDates[index])}</dd></div>
                    <div><dt>Progress status</dt><dd>{savedStatus(planner.focusMilestoneStatuses[index])}</dd></div>
                  </dl>
                </article>
              ) : null)}
            </div>
            <h3 className="planner-small-heading">Milestones for Current Year goals</h3>
            <div className="planner-saved-goal-list">
              {planner.goals.filter((goal) => String(goal.goal ?? '').trim()).map((goal, index) => (
                <article className="planner-saved-goal" key={goal.id || `growth-goal-${index}`}>
                  <h4>{goal.goal}</h4>
                  <dl>
                    <div><dt>My Life focus this goal supports</dt><dd>{goal.growthFocusIndex === '' ? '—' : savedValue(planner.focusAreas[Number(goal.growthFocusIndex)])}</dd></div>
                    <div><dt>Growth milestone</dt><dd>{savedValue(goal.growthMilestone)}</dd></div>
                    <div><dt>Estimated achievement date</dt><dd>{savedValue(goal.growthMilestoneDueDate)}</dd></div>
                    <div><dt>Progress status</dt><dd>{savedStatus(goal.growthMilestoneStatus)}</dd></div>
                    <div><dt>Achievement or effect I expect</dt><dd>{savedValue(goal.growthAchievement)}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
          </section>

          <section className="planner-panel">
            <h3 className="planner-small-heading">Growth reflections</h3>
            <dl className="planner-life-summary-list">
              {GROWTH_AREAS.map((area, index) => (
                <div key={area.title}>
                  <dt>{formatYearText(area.prompt, selectedYear)}</dt>
                  <dd>{index === 2
                    ? planner.qualities.map((quality, qualityIndex) => `Quality ${qualityIndex + 1}: ${savedValue(quality)}`).join('\n')
                    : savedValue(planner.growth[index])}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      );
    }

    return (
      <>
    <section className="planner-panel planner-goal-milestones">
      <div className="planner-section-heading">
        <div><p className="planner-eyebrow">YOUR GOALS, MADE PRACTICAL</p><h2>Milestones that move you forward.</h2></div>
      </div>
      <p className="planner-intro">Connect what you learned about last year with the goals you chose for {selectedYear}.</p>
      {planner.focusAreas.map((area, index) => String(area ?? '').trim() ? (
        <div className="planner-goal-milestone" key={`focus-${index}`}>
          {makeInput(`Milestone for: ${area}`, planner.focusMilestones[index], (value) => updateArrayValue('focusMilestones', index, value), { placeholder: 'What will you work toward in this area?' })}
          <div className="planner-goal-deadline-grid">
            <PlannerDateInput label="Estimated achievement date" value={planner.focusMilestoneDueDates[index]} onChange={(value) => updateArrayValue('focusMilestoneDueDates', index, value)} />
            {makeSelect('Progress status', planner.focusMilestoneStatuses[index], (value) => updateArrayValue('focusMilestoneStatuses', index, value), GOAL_STATUS_OPTIONS)}
          </div>
        </div>
      ) : null)}
      <p className="planner-goal-reminder-note">Set a date and status for each goal or milestone. If device notifications are enabled, we’ll remind you at 9 a.m. in your device time zone on the date and weekly until you mark it Achieved—even when the app is closed.</p>
      {planner.goals.map((goal, index) => String(goal.goal ?? '').trim() ? (
        <article className="planner-goal-comparison" key={`goal-${index}`}>
          <div>
            <p className="planner-eyebrow">THIS YEAR’S GOAL</p>
            <h3>{goal.goal}</h3>
            {goal.action && <p><strong>Action:</strong> {goal.action}</p>}
          </div>
          {makeSelect('Last year’s My Life focus this goal supports', goal.growthFocusIndex, (value) => updateGoal(index, 'growthFocusIndex', value), planner.focusAreas
            .map((area, focusIndex) => ({ value: String(focusIndex), label: area }))
            .filter((option) => String(option.label ?? '').trim()))}
          {goal.growthFocusIndex !== '' && planner.focusAreas[Number(goal.growthFocusIndex)] && (
            <p className="planner-goal-comparison-context">Last year, you identified “{planner.focusAreas[Number(goal.growthFocusIndex)]}” as an area for attention.</p>
          )}
          {makeInput(`Growth milestone for: ${goal.goal}`, goal.growthMilestone, (value) => updateGoal(index, 'growthMilestone', value), { placeholder: 'What step will move this goal forward?' })}
          <div className="planner-goal-deadline-grid">
            <PlannerDateInput label="Estimated achievement date" value={goal.growthMilestoneDueDate} onChange={(value) => updateGoal(index, 'growthMilestoneDueDate', value)} />
            {makeSelect('Progress status', goal.growthMilestoneStatus, (value) => updateGoal(index, 'growthMilestoneStatus', value), GOAL_STATUS_OPTIONS)}
          </div>
          {makeInput(`Achievement or effect I expect from: ${goal.goal}`, goal.growthAchievement, (value) => updateGoal(index, 'growthAchievement', value), { placeholder: 'What result will show this goal made a difference?' })}
        </article>
      ) : null)}
      {!planner.goals.some((goal) => String(goal.goal ?? '').trim()) && (
        <p className="planner-history-message">Add a goal in Current Year to see how it connects with your My Life reflection.</p>
      )}
    </section>
    <section className="planner-growth-stack">
      {GROWTH_AREAS.map((area, areaIndex) => (
        <article className="planner-panel planner-growth-card" key={area.title}>
          <div className="planner-section-heading">
            <div><p className="planner-eyebrow">GROW WITH INTENTION</p><h2>{area.title}</h2></div>
          </div>
          <ul className="planner-prompt-list">{area.questions.map((question) => {
            const prompt = formatYearText(question, selectedYear);
            return <li key={prompt}>{prompt}</li>;
          })}</ul>
          {areaIndex === 2 ? (
            <div className="planner-field-grid planner-three">
              {planner.qualities.map((value, index) => makeInput('Quality I want to develop', value, (next) => updateArrayValue('qualities', index, next), { key: `quality-${index}` }))}
            </div>
          ) : makeInput(formatYearText(area.prompt, selectedYear), planner.growth[areaIndex], (value) => updateArrayValue('growth', areaIndex, value), { multiline: true })}
        </article>
      ))}
    </section>
    <div className="planner-life-save planner-growth-save">
      <p>Growth takes time. Save the milestones and reflections you’ve entered so far.</p>
      <button type="button" className="planner-primary-button" onClick={saveMyGrowth} disabled={!canOpenGrowth || !dataReady || !isOnline || growthSaveRequested}>
      {growthSaveRequested ? 'Saving your growth…' : planner.growthSetupComplete ? 'Update My Growth' : 'Save My Growth'}
      </button>
      <button type="button" className="planner-save-later-button" onClick={saveAndContinueLater} disabled={saveLaterDisabled}>
        {draftSaveBusy ? 'Saving your draft…' : 'Save and continue later'}
      </button>
    </div>
      </>
    );
  };

  const renderYear = () => {
    if (planner.yearSetupComplete && !editingYear && dataReady) {
      return (
        <div className="planner-life-summary">
          <section className="planner-panel">
            <div className="planner-life-summary-header">
              <div>
                <p className="planner-eyebrow">CURRENT YEAR · {selectedYear}</p>
                <h2>Your plan is saved.</h2>
                <p className="planner-intro">Review your goals and commitments, or edit your plan whenever you need.</p>
              </div>
              <button type="button" className="planner-life-edit-button" onClick={() => setEditingYear(true)}>Edit Current Year</button>
            </div>
            {planner.theme && <div className="planner-year-theme"><span>MY THEME FOR {selectedYear}</span><strong>{planner.theme}</strong></div>}
            <h3 className="planner-small-heading">My goals</h3>
            <div className="planner-saved-goal-list">
              {planner.goals.filter((goal) => String(goal.goal ?? '').trim() || String(goal.action ?? '').trim()).map((goal, index) => (
                <article className="planner-saved-goal" key={goal.id || `goal-${index}`}>
                  <h4>{savedValue(goal.goal)}</h4>
                  <dl>
                    <div><dt>Action I will take</dt><dd>{savedValue(goal.action)}</dd></div>
                    <div><dt>Estimated achievement date</dt><dd>{savedValue(goal.goalDueDate)}</dd></div>
                    <div><dt>Progress status</dt><dd>{savedStatus(goal.goalStatus)}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
            <dl className="planner-life-summary-list">
              <div><dt>My first step towards achieving these goals</dt><dd>{savedValue(planner.firstStep)}</dd></div>
            </dl>
          </section>

          <section className="planner-panel">
            <h3 className="planner-small-heading">My commitments</h3>
            <dl className="planner-life-summary-list">
              {[
                ['I will stop doing', planner.stop],
                ['I will start doing', planner.start],
                ['I will continue doing', planner.continue]
              ].map(([label, values]) => (
                <div key={label}><dt>{label}</dt><dd>{values.map((value) => String(value ?? '').trim()).filter(Boolean).join('\n') || '—'}</dd></div>
              ))}
            </dl>
          </section>

          <section className="planner-panel">
            <h3 className="planner-small-heading">Accountability and declaration</h3>
            <dl className="planner-life-summary-list">
              {ACCOUNTABILITY_QUESTIONS.map((question, index) => (
                <div key={question}><dt>{question}</dt><dd>{savedValue(planner.accountability[index])}</dd></div>
              ))}
              <div><dt>Declaration</dt><dd>{planner.declarationAgreed ? 'Affirmed' : 'Not affirmed'}</dd></div>
              <div><dt>Signature</dt><dd>{planner.signature ? 'Signature saved' : 'Not signed'}</dd></div>
              <div><dt>Date and time signed</dt><dd>{formatPlannerSignedAt(planner.signedDate) || '—'}</dd></div>
              <div><dt>My word for {selectedYear}</dt><dd>{savedValue(planner.word)}</dd></div>
            </dl>
          </section>
        </div>
      );
    }

    return (
      <>
      <section className="planner-panel">
        <div className="planner-section-heading">
          <div><p className="planner-eyebrow">MAKE IT MEANINGFUL</p><h2>My goals for {selectedYear}.</h2></div>
        </div>
        <p className="planner-intro">Create as many meaningful goals as you need. Small, specific steps add up.</p>
        {String(planner.theme ?? '').trim() && (
          <div className="planner-year-theme">
            <span>MY THEME FOR {selectedYear}</span>
            <strong>{planner.theme}</strong>
            <small>Carried forward from My Life and saved as your word for the year.</small>
          </div>
        )}
        <div className="planner-goal-list">
          {planner.goals.map((goal, index) => (
            <div className="planner-goal-row" key={`goal-${index}`}>
              {makeInput('My goal', goal.goal, (value) => updateGoal(index, 'goal', value))}
              {makeInput('Action I will take', goal.action, (value) => updateGoal(index, 'action', value))}
              <button type="button" className="planner-remove-goal" aria-label="Remove this goal" onClick={() => setDialog({ type: 'removeGoal', index })}>Remove</button>
              <div className="planner-goal-deadline-grid">
                <PlannerDateInput label="Estimated achievement date" value={goal.goalDueDate} onChange={(value) => updateGoal(index, 'goalDueDate', value)} />
                {makeSelect('Progress status', goal.goalStatus, (value) => updateGoal(index, 'goalStatus', value), GOAL_STATUS_OPTIONS)}
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="planner-add-goal" onClick={addGoal}>＋ Add another goal</button>
        {makeInput('My first step towards achieving these goals', planner.firstStep, (value) => updatePlanner('firstStep', value), { multiline: true })}
      </section>

      <section className="planner-panel">
        <div className="planner-section-heading">
          <div><p className="planner-eyebrow">A PERSONAL COMMITMENT</p><h2>Choose what comes next.</h2></div>
        </div>
        {[
          ['STOP', 'stop', 'Habits I am ready to let go of', 'I will stop doing'],
          ['START', 'start', 'New habits I will make room for', 'I will start doing'],
          ['CONTINUE', 'continue', 'Good things I will keep doing', 'I will continue doing']
        ].map(([title, key, prompt, inputLabel]) => (
          <div className="planner-commitment-group" key={key}>
            <div className="planner-commitment-title"><span>{title}</span><small>{prompt}</small></div>
            <div className="planner-commitment-list">
              {planner[key].map((value, index) => makeInput(inputLabel, value, (next) => updateArrayValue(key, index, next), { key: `${key}-${index}` }))}
            </div>
          </div>
        ))}
      </section>

      <section className="planner-panel">
        <div className="planner-section-heading">
          <div><p className="planner-eyebrow">KEEP YOURSELF ACCOUNTABLE</p><h2>Progress, not perfection.</h2></div>
        </div>
        <div className="planner-question-list">
          {ACCOUNTABILITY_QUESTIONS.map((question, index) => makeInput(question, planner.accountability[index], (value) => updateArrayValue('accountability', index, value), { key: `accountability-${index}` }))}
        </div>
        <div className="planner-review-note"><span aria-hidden="true">↗</span> Suggested check-ins: end of March, June, September and December.</div>
      </section>

      <section className="planner-panel planner-declaration">
        <p className="planner-eyebrow">MY DECLARATION FOR {selectedYear}</p>
        <blockquote>
          I understand that my growth is my responsibility. I will be intentional about my choices, disciplined with my time, committed to my goals and willing to learn from my mistakes.
          <br /><br />
          I will not settle for merely getting older; I will work towards becoming wiser, better, stronger and more useful.
        </blockquote>
        <label className="planner-declaration-check">
          <input type="checkbox" checked={planner.declarationAgreed} onChange={(event) => updatePlanner('declarationAgreed', event.target.checked)} />
          <span>I affirm this declaration and commit to working toward my goals for {selectedYear}.</span>
        </label>
        <PlannerSignaturePad value={planner.signature} onChange={savePlannerSignature} />
        <div className="planner-field-grid">
          {makeInput(`My word for ${selectedYear}`, planner.word, (value) => updatePlanner('word', value))}
          <div className="planner-signed-at" role="status" aria-live="polite">
            <strong>Date and time signed</strong>
            <span>{formatPlannerSignedAt(planner.signedDate) || 'Added automatically when you sign.'}</span>
          </div>
        </div>
        <p className="planner-last-reminder">Your future is influenced by the decisions, habits and actions you practise today.</p>
      </section>
      <div className="planner-year-save">
        {!hasActionableGoal(planner) && <p>Add at least one current-year goal and its action step before moving to My Growth.</p>}
        <button type="button" className="planner-primary-button" onClick={saveCurrentYear} disabled={!canOpenCurrentYear || !hasActionableGoal(planner) || !dataReady || !isOnline || yearSaveRequested}>
          {yearSaveRequested ? 'Saving your current-year plan…' : planner.yearSetupComplete ? 'Update Current Year and continue to My Growth' : 'Save Current Year and continue to My Growth'}
        </button>
        <button type="button" className="planner-save-later-button" onClick={saveAndContinueLater} disabled={saveLaterDisabled}>
          {draftSaveBusy ? 'Saving your draft…' : 'Save and continue later'}
        </button>
      </div>
      </>
    );
  };

  const renderShopBookBoard = () => {
    const currentIndex = shopBooks.length ? activeShopBookIndex % shopBooks.length : 0;
    const book = shopBooks[currentIndex];

    return (
      <section className="planner-panel planner-shop-board" aria-labelledby="planner-shop-books-title">
        <div className="planner-shop-board-heading">
          <div>
            <p className="planner-eyebrow">PAZ SHOP · BOOKS</p>
            <h2 id="planner-shop-books-title">Find your next good read.</h2>
          </div>
          {shopBooks.length > 1 && (
            <div className="planner-shop-book-controls" role="group" aria-label="Book carousel controls">
              <button type="button" aria-label="Previous book" onClick={() => setActiveShopBookIndex((index) => (index - 1 + shopBooks.length) % shopBooks.length)}>‹</button>
              <span aria-live="polite">{currentIndex + 1} / {shopBooks.length}</span>
              <button type="button" aria-label={shopBooksPaused ? 'Resume automatic book slides' : 'Pause automatic book slides'} onClick={() => setShopBooksPaused((paused) => !paused)}>
                {shopBooksPaused ? 'Play' : 'Pause'}
              </button>
              <button type="button" aria-label="Next book" onClick={() => setActiveShopBookIndex((index) => (index + 1) % shopBooks.length)}>Next</button>
            </div>
          )}
        </div>

        {shopBooksLoading ? (
          <p className="planner-shop-book-message" role="status">Loading published PAZ Shop books…</p>
        ) : shopBooksError ? (
          <div className="planner-shop-book-message" role="alert">
            <p>{shopBooksError}</p>
            <button type="button" className="planner-retry-button" onClick={() => setShopBooksReload((reload) => reload + 1)}>Try loading books again</button>
          </div>
        ) : !book ? (
          <p className="planner-shop-book-message">There are no PAZ Shop books available right now.</p>
        ) : (
          <article className="planner-shop-book-slide" key={book.id} aria-live={shopBooksPaused ? 'polite' : 'off'}>
            <ProductCover product={book} className="planner-shop-book-cover" />
            <div className="planner-shop-book-copy">
              <div className="planner-shop-book-details" role="region" tabIndex={0} aria-label={`Book details: ${book.title}`}>
                <span className="planner-shop-book-category">{book.category || 'PAZ Shop book'}</span>
                <h3>{book.title}</h3>
                <p>{book.description || 'Discover this book in the PAZ Shop.'}</p>
              </div>
              <a className="planner-shop-book-link" href={getShopBookUrl(book)} target="_blank" rel="noopener noreferrer" title="Opens the PAZ Shop in a new browser tab">
                {getShopBookActionLabel(book)}
              </a>
            </div>
          </article>
        )}
      </section>
    );
  };

  const renderPulse = () => {
    if (!dataReady) {
      return (
        <div className="planner-history-error">
          <p className="planner-history-message" role="status">{authError || `Loading your ${selectedYear} plan…`}</p>
          {isOnline && <button type="button" className="planner-retry-button" onClick={() => { setAuthError(''); setRetryLoad((current) => current + 1); }}>Retry loading your plan</button>}
        </div>
      );
    }

    const sections = [
      ['life', 'MY LIFE', 'Reflection and life check-in', progress.life],
      ['year', 'CURRENT YEAR', `Plans and commitments for ${selectedYear}`, progress.year],
      ['growth', 'MY GROWTH', 'Goals for the person you are becoming', progress.growth]
    ];
    const focusAreas = planner.focusAreas.map((area) => String(area ?? '').trim()).filter(Boolean);

    return (
      <>
        <section className="planner-panel planner-pulse-overview">
          <div className="planner-pulse-heading">
            <div>
              <p className="planner-eyebrow">YOUR {selectedYear} CHECK-IN</p>
              <h2>Your progress, in one place.</h2>
              <p>These indicators count what you’ve written. They’re a guide for reflection, not a measure of your worth.</p>
            </div>
            <div className="planner-pulse-total">
              <strong>{progress.total}%</strong>
              <span>PLAN COMPLETE</span>
            </div>
          </div>
          <div className="planner-pulse-grid">
            {sections.map(([tab, title, description, sectionProgress]) => (
              <button
                type="button"
                className="planner-pulse-card"
                key={tab}
                disabled={(tab === 'year' && !canOpenCurrentYear) || (tab === 'growth' && !canOpenGrowth)}
                onClick={() => {
                  setActiveTab(tab);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                <span className="planner-pulse-card-heading">
                  <strong>{title}</strong>
                  <b>{sectionProgress.percent}%</b>
                </span>
                <span className="planner-pulse-track"><span style={{ width: `${sectionProgress.percent}%` }} /></span>
                <span className="planner-pulse-description">{description}</span>
                <span className="planner-pulse-count">{sectionProgress.completed} of {sectionProgress.total} items complete</span>
                <span className="planner-pulse-open">Open section</span>
              </button>
            ))}
          </div>
        </section>

        <section className="planner-panel planner-balance-panel">
          <div>
            <p className="planner-eyebrow">LIFE BALANCE</p>
            <h2>Your self-check, at a glance.</h2>
            <p className="planner-intro">An average of the life areas you’ve rated in My Life. Use it as a reflection prompt, not a grade.</p>
          </div>
          <div className="planner-balance-summary">
            <strong>{progress.lifeAverage || '—'}</strong>
            <span>{progress.lifeAverage ? `out of 5 · ${progress.ratedAreas} areas rated` : 'Rate your life areas to see an average'}</span>
          </div>
          <div className="planner-focus-summary">
            <h3>Areas you want to focus on</h3>
            {focusAreas.length
              ? <div className="planner-focus-chips">{focusAreas.map((area) => <span key={area}>{area}</span>)}</div>
              : <p>Add your focus areas in My Life to see them here.</p>}
          </div>
          <div className="planner-goals-summary">
            <div><strong>{progress.goalsNamed}</strong><span>goals started</span></div>
            <div><strong>{progress.goalsActionable}</strong><span>with an action step</span></div>
            <p>Your {selectedYear} plan</p>
          </div>
        </section>
      </>
    );
  };

  const renderMore = () => (
      <nav className="planner-more-list" aria-label="More planner tools">
        <button type="button" className="planner-more-item" onClick={() => openMoreSection('pulse')}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><path d="m3 17 6-6 4 4 8-9M15 6h6v6" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Life Pulse</strong><small>Progress across My Life, My Growth and your yearly plan.</small></span>
        </button>
        <button type="button" className="planner-more-item" onClick={() => openMoreSection('history')}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5m4-1v5l3 2" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Year by Year</strong><small>Saved plans, recorded achievements and progress rates for each year.</small></span>
        </button>
        <button type="button" className="planner-more-item" onClick={() => openMoreSection('settings')}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-4 2v4" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Settings</strong><small>Manage reminders, password and privacy.</small></span>
        </button>
        <button type="button" className="planner-more-item" onClick={() => { setProfilePhotoError(''); setDialog({ type: 'profileSettings' }); }}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Profile</strong><small>Update your name, gender and profile photo.</small></span>
        </button>
      </nav>
  );

  const renderSettings = () => (
    <>
      <section className="planner-panel planner-history-intro">
        <p className="planner-eyebrow">YOUR ACCOUNT</p>
        <h2>Settings that make this space yours.</h2>
        <p className="planner-intro">Manage device reminders, password and privacy.</p>
      </section>
      <nav className="planner-more-list" aria-label="Account settings">
        <button type="button" className="planner-more-item" onClick={() => setDialog({ type: 'notificationSettings' })}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Device notifications</strong><small>{pushStatus === 'enabled' ? 'Reminders are enabled on this device.' : pushStatus === 'unsupported' ? 'Not available in this browser.' : 'Choose whether this device can send you reminders.'}</small></span>
        </button>
        <button type="button" className="planner-more-item" onClick={openPasswordDialog}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Password &amp; security</strong><small>Change the password for your account.</small></span>
        </button>
        <button type="button" className="planner-more-item" onClick={() => setDialog({ type: 'privacy' })}>
          <span className="planner-more-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"><path d="M12 3 20 6v5c0 5-3.4 8.2-8 10-4.6-1.8-8-5-8-10V6l8-3Z" /><path d="m9 12 2 2 4-4" /></svg>
          </span>
          <span className="planner-more-copy"><strong>Privacy &amp; data use</strong><small>Review what planner data is saved and how it is used.</small></span>
        </button>
      </nav>
    </>
  );

  const renderHistory = () => (
    <>
      <section className="planner-panel planner-history-intro">
        <p className="planner-eyebrow">YOUR JOURNEY</p>
        <h2>Every year is part of your story.</h2>
        <p className="planner-intro">Your saved My Life reflections and yearly plans are listed together by year. Open either section to edit its fields.</p>
      </section>
      {!isOnline ? (
        <p className="planner-history-message">Connect to the internet to load your saved annual plans.</p>
      ) : !availableYearKey && authError ? (
        <div className="planner-history-error">
          <p className="planner-alert" role="alert">{authError}</p>
          <button type="button" className="planner-retry-button" onClick={() => { setAuthError(''); setRetryLoad((current) => current + 1); }}>Retry loading years</button>
        </div>
      ) : !availableYearKey ? (
        <p className="planner-history-message">Your saved annual plans and achievements will appear here.</p>
      ) : historyLoading ? (
        <p className="planner-history-message" role="status">Loading your saved years…</p>
      ) : historyError ? (
        <div className="planner-history-error">
          <p className="planner-alert" role="alert">{historyError}</p>
          <button type="button" className="planner-retry-button" onClick={() => setHistoryRefresh((current) => current + 1)}>Try again</button>
        </div>
      ) : yearHistory.length === 0 ? (
        <p className="planner-history-message">Your saved annual plans and achievements will appear here.</p>
      ) : (
        <div className="planner-history-grid">
          {yearHistory.map(({ year, planner: savedPlanner }) => {
            const yearProgress = measurePlannerProgress(savedPlanner);
            const achievements = String(savedPlanner.review[1] ?? '').trim();
            return (
              <article className="planner-history-card" key={year}>
                <div className="planner-history-heading">
                  <div>
                    <p className="planner-eyebrow">MY LIFE + YEAR PLAN</p>
                    <h3>{year}</h3>
                    <span className="planner-history-name">{savedPlanner.name || 'Your saved planner'}</span>
                  </div>
                  <strong>{yearProgress.total}%<span>complete</span></strong>
                </div>
                <div className="planner-pulse-track"><span style={{ width: `${yearProgress.total}%` }} /></div>
                <p className="planner-history-label">{savedPlanner.lifeSetupComplete ? 'My Life reflection saved' : 'My Life reflection ready to edit'}</p>
                <p className="planner-history-label">Achievements from {year - 1}</p>
                <p className="planner-history-achievements">{achievements || 'No achievements have been recorded in this plan yet.'}</p>
                <div className="planner-history-details">
                  <span>{savedPlanner.gender ? `Gender: ${savedPlanner.gender}` : 'Gender not set'}</span>
                  <span>{savedPlanner.theme ? `Theme: ${savedPlanner.theme}` : 'No theme set yet'}</span>
                  <span>{yearProgress.goalsActionable} goals with action steps</span>
                </div>
                <div className="planner-history-actions">
                  <button type="button" className="planner-history-open" onClick={() => openHistoricalPlan(year, 'life')}>Edit My Life</button>
                  <button type="button" className="planner-history-open" onClick={() => openHistoricalPlan(year, 'year')}>Edit {year} plan</button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );

  const displaySaveStatus = !isOnline
    ? 'Offline — changes are not syncing'
    : session && !dataReady
      ? authError ? 'Your planner needs attention' : 'Loading your planner…'
      : saveStatus;
  const unreadNotifications = notifications.filter((item) => !item.read).length;
  const accountName = session?.user?.user_metadata?.full_name || planner.name || 'Your planner profile';
  const notificationPermission = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  const isMoreTab = activeTab === 'more';
  const isMoreHome = isMoreTab && moreSection === 'home';
  const isIos = isIosDevice();
  const installBusyLabel = installPrompt ? 'Opening…' : 'Preparing…';
  useEffect(() => {
    if (!session || successStep || activeTab !== 'life' || shopBooksPaused || shopBooks.length < 2) return undefined;
    const timer = window.setInterval(() => {
      setActiveShopBookIndex((index) => (index + 1) % shopBooks.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [activeShopBookIndex, activeTab, successStep, session, shopBooks.length, shopBooksPaused]);
  const firstName = String(planner.name ?? '').trim().split(/\s+/)[0] || 'there';
  const successCopy = {
    life: {
      eyebrow: successWasUpdate ? 'YOUR REFLECTION IS UPDATED' : 'YOUR REFLECTION IS SAVED',
      heading: `You did it, ${firstName}.`,
      description: successWasUpdate
        ? `Your My Life reflection for ${selectedYear} has been updated. Honest reflection is a strong beginning; carry what you learned into the year ahead.`
        : `Your My Life reflection for ${selectedYear} is saved. Honest reflection is a strong beginning; carry what you learned into the year ahead.`,
      nextTitle: 'Ready for your next step?',
      nextDescription: 'Build this year’s goals from your reflections, then connect them to your growth.',
      button: 'Go to Current Year'
    },
    year: {
      eyebrow: successWasUpdate ? 'YOUR PLAN IS UPDATED' : 'YOUR PLAN IS SAVED',
      heading: `A meaningful year starts with intention, ${firstName}.`,
      description: successWasUpdate
        ? `Your ${selectedYear} goals have been updated. Small, consistent actions can turn the plans you made into progress.`
        : `Your ${selectedYear} goals are saved. Small, consistent actions can turn the plans you made into progress.`,
      nextTitle: 'Keep your growth moving.',
      nextDescription: 'Add milestones and reflections that will help you follow through on your goals.',
      button: 'Go to My Growth'
    },
    growth: {
      eyebrow: successWasUpdate ? 'YOUR GROWTH IS UPDATED' : 'YOUR GROWTH IS SAVED',
      heading: `Every step forward matters, ${firstName}.`,
      description: successWasUpdate
        ? 'Your growth reflections and milestones have been updated. Keep returning to them as you learn, adjust, and celebrate progress.'
        : 'Your growth reflections and milestones are saved. Keep returning to them as you learn, adjust, and celebrate progress.',
      nextTitle: 'Look how far you have come.',
      nextDescription: 'Your year-by-year journey brings your reflections, goals, and progress together.',
      button: 'Review My Journey'
    }
  }[successStep];
  const continueAfterSuccess = () => {
    const nextTab = successStep === 'life' ? 'year' : successStep === 'year' ? 'growth' : 'more';
    setSuccessStep('');
    if (nextTab === 'more') setMoreSection('history');
    setActiveTab(nextTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const profileAvatarUrl = session?.user?.user_metadata?.avatar_url
    || session?.user?.user_metadata?.picture
    || session?.user?.user_metadata?.photo_url
    || '';
  const renderProfileAvatar = (className = 'planner-avatar') => (
    <span className={className} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg>
      {profileAvatarUrl && <img key={profileAvatarUrl} src={profileAvatarUrl} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
    </span>
  );

  return (
    <main className="planner-app">
      <header className="planner-topbar">
        <div className="planner-brand">
          <img className="planner-brand-logo" src="/logo/logo2.jpeg" alt="" />
          <span>PAZ <span className="planner-brand-light">PLANNER</span></span>
        </div>
        <div className="planner-topbar-actions" ref={headerMenuRef}>
          {session && <span className="planner-saved-indicator"><i />{displaySaveStatus}</span>}
          {!isInstalled && !showInstallNudge && (
            <button className="planner-install-button" type="button" onClick={installApp} disabled={installing} aria-busy={installing}>
              {installing && <span className="planner-install-spinner" aria-hidden="true" />}
              {installing ? installBusyLabel : isIos ? 'Add to Home' : 'Install app'}
            </button>
          )}
          <button
            type="button"
            className={`planner-icon-button planner-refresh-button${appRefreshState !== 'idle' ? ' is-refreshing' : ''}`}
            aria-label={appRefreshState === 'idle' ? 'Refresh planner app' : appRefreshState === 'checking' ? 'Checking for planner updates' : 'Installing planner update'}
            title={appRefreshState === 'idle' ? 'Refresh planner app' : 'Updating planner…'}
            aria-busy={appRefreshState !== 'idle'}
            disabled={appRefreshState !== 'idle'}
            onClick={refreshPlannerApp}
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.4-3" />
            </svg>
          </button>
          <button
            type="button"
            className="planner-icon-button"
            aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ''}`}
            aria-haspopup="dialog"
            aria-expanded={headerMenu === 'notifications'}
            aria-controls="planner-notifications-menu"
            onClick={() => {
              const opening = headerMenu !== 'notifications';
              if (opening) setNotifications((current) => current.map((item) => ({ ...item, read: true })));
              setHeaderMenu(opening ? 'notifications' : null);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" />
            </svg>
            {unreadNotifications > 0 && <span className="planner-notification-dot" aria-hidden="true">{unreadNotifications > 9 ? '9+' : unreadNotifications}</span>}
          </button>
          {headerMenu === 'notifications' && (
            <section className="planner-menu-popover planner-notifications-popover" id="planner-notifications-menu" role="dialog" aria-label="Notifications">
              <p className="planner-menu-eyebrow">NOTIFICATIONS</p>
              {notifications.length ? notifications.map((item) => (
                <article className={`planner-notification-item ${item.read ? 'is-read' : ''}`} key={item.id}>
                  <span className={`planner-notification-mark ${item.tone === 'warning' ? 'needs-attention' : ''}`} aria-hidden="true" />
                  <div>
                    <strong>{item.title}</strong>
                    <p>{item.message}</p>
                    <time dateTime={new Date(item.updatedAt).toISOString()}>
                      {new Date(item.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </time>
                  </div>
                </article>
              )) : (
                <p className="planner-notification-empty">You’re all caught up. Updates about your plan will appear here.</p>
              )}
              <div className="planner-push-settings">
                <strong>Device notifications</strong>
                <p aria-live="polite">
                  {!session
                    ? 'Sign in to enable notifications on this device.'
                    : pushStatus === 'enabled'
                      ? pushMessage || 'Weekly check-ins and goal or milestone deadline reminders are set for 9:00 AM local time.'
                      : pushMessage || 'Get weekly check-ins and deadline reminders, even when the planner is closed.'}
                </p>
                {session && pushSupported && (
                  <button
                    type="button"
                    className="planner-push-toggle"
                    onClick={toggleDeviceNotifications}
                    disabled={pushBusy || pushStatus === 'checking' || (pushStatus === 'error' && !pushPublicKey)}
                  >
                    {pushBusy ? 'Updating…' : pushStatus === 'enabled' ? 'Turn off on this device' : 'Enable on this device'}
                  </button>
                )}
              </div>
            </section>
          )}
          <button
            type="button"
            className="planner-icon-button"
            aria-label="Account and profile"
            aria-haspopup="dialog"
            aria-expanded={headerMenu === 'account'}
            aria-controls="planner-account-menu"
            onClick={() => setHeaderMenu((current) => current === 'account' ? null : 'account')}
          >
            {renderProfileAvatar()}
          </button>
          {headerMenu === 'account' && (
            <section className="planner-menu-popover planner-account-popover" id="planner-account-menu" role="dialog" aria-label="Account and profile">
              {session ? (
                <>
                  <p className="planner-menu-eyebrow">PROFILE</p>
                  <strong className="planner-profile-name">{accountName}</strong>
                  <p className="planner-profile-email">{session.user?.email}</p>
                  <div className="planner-profile-photo">
                    {renderProfileAvatar('planner-avatar planner-avatar-large')}
                    <div><strong>Profile photo</strong><span>JPG, PNG or WebP · up to 5 MB</span></div>
                  </div>
                  <input className="planner-photo-input" ref={profilePhotoInputRef} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a profile photo" onChange={updateProfilePhoto} />
                  <button type="button" className="planner-menu-action secondary" disabled={profilePhotoBusy} onClick={() => profilePhotoInputRef.current?.click()}>
                    {profilePhotoBusy ? 'Updating photo…' : 'Change profile photo'}
                  </button>
                  {profilePhotoError && <p className="planner-alert" role="alert">{profilePhotoError}</p>}
                  <button type="button" className="planner-menu-action secondary" onClick={openSettings}>Settings</button>
                  <button type="button" className="planner-menu-action" onClick={() => { setHeaderMenu(null); setDialog({ type: 'signOut' }); }}>
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <p className="planner-menu-eyebrow">ACCOUNT</p>
                  <p className="planner-menu-copy">Sign in to continue to your planner.</p>
                  <button type="button" className="planner-menu-action" onClick={() => openAuthForm('login')}>Sign in</button>
                  <button type="button" className="planner-menu-action secondary" onClick={() => openAuthForm('signup')}>Create an account</button>
                </>
              )}
            </section>
          )}
        </div>
      </header>
      {!isInstalled && showInstallNudge && (
        <section className="planner-install-banner" aria-label="Install PAZ Planner">
          <div className="planner-install-banner-copy">
            <strong>Install PAZ Planner on this device</strong>
            <span>Get quick access and an app-like experience. You can keep using the planner in your browser too.</span>
          </div>
          <button type="button" className="planner-install-banner-action" onClick={installApp} disabled={installing} aria-busy={installing}>
            {installing && <span className="planner-install-spinner" aria-hidden="true" />}
            {installing ? installBusyLabel : installPrompt ? 'Install app' : isIos ? 'Add to Home' : 'How to install'}
          </button>
          <button
            type="button"
            className="planner-install-banner-dismiss"
            onClick={() => setShowInstallNudge(false)}
            aria-label="Dismiss install invitation"
          >
            ×
          </button>
        </section>
      )}
      {appRefreshError && <p className="planner-refresh-error" role="alert">{appRefreshError}</p>}

      {!authSessionReady ? (
        <section className="planner-onboarding-loading" role="status">Checking your saved planner…</section>
      ) : !session && plannerIntroVisible ? (
        <PlannerWelcomeIntro onLogin={() => openAuthForm('login')} />
      ) : !session ? (
        <section className="planner-auth-layout">
          <div className="planner-auth-copy">
            <p className="planner-eyebrow">A LITTLE SPACE TO BECOME</p>
            <h1>Look back.<br /><em>Grow forward.</em></h1>
            <p className="planner-auth-description">A thoughtful space to reflect, create goals and shape the person you want to become year after year.</p>
            <div className="planner-verse"><span>“</span><p>Commit to the LORD whatever you do, and he will establish your plans.<small>PROVERBS 16:3</small></p></div>
            <div className="planner-auth-features"><span>01 <b>Your own private planner</b></span><span>02 <b>Save and return anytime</b></span><span>03 <b>Works on your phone</b></span></div>
          </div>
          <div className="planner-auth-card">
            <img className="planner-mobile-mark" src="/logo/logo2.jpeg" alt="" />
            <p className="planner-eyebrow">{authMode === 'signup' ? 'YOUR NEXT CHAPTER' : 'WELCOME BACK'}</p>
            <h2>{authMode === 'signup' ? 'Make this year yours.' : 'Pick up where you left off.'}</h2>
            <p className="planner-auth-subtitle">{authMode === 'signup' ? 'Create your account to start your personal plan.' : 'Sign in to open your saved plan.'}</p>
            <form onSubmit={submitAuth} className="planner-auth-form">
              {authMode === 'signup' && <label className="planner-field"><span>Your name</span><input autoComplete="name" value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="How should we call you?" required /></label>}
              <label className="planner-field"><span>Email address</span><input type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="you@example.com" required /></label>
              <label className="planner-field"><span>Password</span><input type="password" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={authMode === 'signup' ? 'At least 12 characters' : 'Your password'} minLength={authMode === 'signup' ? 12 : undefined} required /></label>
              {authError && <p className="planner-alert" role="alert">{authError}</p>}
              {authNotice && <p className="planner-notice" role="status">{authNotice}</p>}
              <button type="submit" className="planner-primary-button" disabled={authBusy || isSupabaseStub}>{authBusy ? 'One moment…' : authMode === 'signup' ? 'Create my planner' : 'Sign in'}</button>
              {isSupabaseStub && <p className="planner-setup-note">Planner accounts need Supabase credentials configured by the site owner.</p>}
            </form>
            <div className="planner-divider"><span>or</span></div>
            <button type="button" className="planner-google-button" onClick={signInWithGoogle} disabled={authBusy}>
              <svg className="planner-google-logo" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.91 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.73 7.18l7.74 6c4.52-4.18 7.03-10.34 7.03-17.65Z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-3-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.64 0 20.2 0 24s.92 7.36 2.55 10.78l7.98-6.19Z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.92-5.8l-7.74-6c-2.13 1.43-4.86 2.27-8.18 2.27-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" />
              </svg>
              Sign up or sign in with Google
            </button>
            <p className="planner-auth-switch">
              {authMode === 'signup' ? 'Already have a planner?' : 'New to the planner?'}{' '}
              <button type="button" onClick={() => { setAuthMode(authMode === 'signup' ? 'login' : 'signup'); setAuthError(''); setAuthNotice(''); }}>
                {authMode === 'signup' ? 'Sign in' : 'Create an account'}
              </button>
            </p>
            <button type="button" className="planner-install-link planner-auth-privacy-link" onClick={() => setDialog({ type: 'privacy' })}>Privacy &amp; Data Use</button>
            {!isInstalled && !showInstallNudge && (
              <button type="button" className="planner-install-link" onClick={installApp} disabled={installing} aria-busy={installing}>
                {installing && <span className="planner-install-spinner" aria-hidden="true" />}
                {installing ? installBusyLabel : isIos ? '＋ Add PAZ Planner' : '＋ Install PAZ Planner'}
              </button>
            )}
          </div>
        </section>
      ) : successStep ? (
        <div className="planner-dashboard planner-success-dashboard">
          <section className="planner-success-screen" aria-labelledby="planner-success-title">
            <span className="planner-success-mark" aria-hidden="true">✓</span>
            <p className="planner-eyebrow">{successCopy.eyebrow}</p>
            <h1 id="planner-success-title">{successCopy.heading}</h1>
            <p>{successCopy.description}</p>
            <div className="planner-success-next">
              <strong>{successCopy.nextTitle}</strong>
              <span>{successCopy.nextDescription}</span>
            </div>
            <button type="button" className="planner-primary-button" onClick={continueAfterSuccess}>{successCopy.button}</button>
          </section>
        </div>
      ) : (
        <div className="planner-dashboard">
          {!isMoreTab && <section className="planner-welcome">
            <div className="planner-welcome-copy">
              <aside className="planner-memory-verse-card" aria-live="polite">
                <span className="planner-memory-verse-label">MEMORY VERSE · {selectedYear}</span>
                {memoryVerseLoading ? (
                  <span className="planner-memory-verse-message">Loading this year’s memory verse…</span>
                ) : memoryVerseError ? (
                  <>
                    <span className="planner-memory-verse-message">This year’s memory verse could not be loaded.</span>
                    <button type="button" onClick={() => setMemoryVerseRetry((current) => current + 1)}>Try again</button>
                  </>
                ) : memoryVerse ? (
                  <>
                    <span className="planner-memory-verse-text">{memoryVerse.text}</span>
                    <strong className="planner-memory-verse-reference">{memoryVerse.reference}</strong>
                  </>
                ) : (
                  <span className="planner-memory-verse-message">No memory verse has been set for {selectedYear} yet.</span>
                )}
              </aside>
              <p className="planner-eyebrow">YOUR {selectedYear} PERSONAL DEVELOPMENT PLAN</p>
              <h1>A year to <em>become.</em></h1>
              <p>Hi{planner.name ? `, ${planner.name.split(' ')[0]}` : ''}. Take a breath, get honest, and make a plan that feels like yours.</p>
              <div className="planner-welcome-theme">
                <span>MY THEME FOR {selectedYear}</span>
                <strong>{planner.theme || 'Write your theme in My Life'}</strong>
              </div>
            </div>
            <div className="planner-progress-card">
              <div className="planner-progress-label"><span>YOUR PLAN</span><strong>{progress.total}%</strong></div>
              <div className="planner-progress-track"><span style={{ width: `${progress.total}%` }} /></div>
              <p>{progress.total === 100 ? 'A thoughtful plan, made by you.' : 'Every reflection is a step forward.'}</p>
              <div className="planner-progress-divider" />
              <span className="planner-save-caption"><i />{displaySaveStatus}</span>
            </div>
          </section>}
          {activeTab === 'life' && renderShopBookBoard()}
          {!isMoreTab && <div className="planner-year-toolbar">
            <div className="planner-year-selector" ref={yearMenuRef}>
              <span className="planner-year-label">YOUR ANNUAL PLANS</span>
              <button type="button" className="planner-year-trigger" aria-haspopup="listbox" aria-expanded={yearMenuOpen} onClick={() => setYearMenuOpen((open) => !open)}>
                <span>{selectedYear} plan</span><span className="planner-year-chevron" aria-hidden="true">{yearMenuOpen ? '−' : '+'}</span>
              </button>
              {yearMenuOpen && (
                <div className="planner-year-menu" role="listbox" aria-label="Choose a planner year">
                  {[...new Set([selectedYear, ...availableYears])].sort((left, right) => right - left).map((year) => (
                    <button type="button" role="option" aria-selected={year === selectedYear} className={year === selectedYear ? 'is-selected' : ''} key={year} onClick={() => selectAnnualPlan(year)}>
                      <span>{year}</span><small>{year === selectedYear ? 'CURRENT PLAN' : 'OPEN PLAN'}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="planner-new-year-button" onClick={openNewPlanDialog}>＋ New year plan</button>
          </div>}
          {!isMoreTab && authError && <p className="planner-alert planner-dashboard-alert" role="alert">{authError}</p>}
          {!isMoreTab && !authError && authNotice.includes('welcome email could not be sent yet') && <p className="planner-alert planner-dashboard-alert" role="alert">{authNotice}</p>}
          {!isMoreTab && session && dataReady && authError && (
            <button type="button" className="planner-retry-button" onClick={() => setRetrySave((current) => current + 1)}>
                {displaySaveStatus.includes('email needs attention') ? 'Retry welcome email' : 'Retry saving your plan'}
            </button>
          )}
          {!isMoreTab && session && !dataReady && isOnline && (
            <button type="button" className="planner-retry-button" onClick={() => { setAuthError(''); setRetryLoad((current) => current + 1); }}>
              Retry loading your planner
            </button>
          )}
          {activeTab === 'more' && moreSection !== 'home' && (
            <button type="button" className="planner-subpage-back" onClick={() => setMoreSection('home')}>More</button>
          )}
          {!isMoreHome && <div className="planner-content-heading">
            <div>
              <p className="planner-eyebrow">
                {activeTab !== 'more' ? 'YOUR PERSONAL WORKBOOK' : moreSection === 'pulse' ? 'LIFE PULSE' : moreSection === 'history' ? 'YEAR BY YEAR' : moreSection === 'settings' ? 'ACCOUNT SETTINGS' : 'MORE TO EXPLORE'}
              </p>
              <h2>
                {activeTab === 'life' ? 'My life, as it is.' : activeTab === 'growth' ? 'My growth, on purpose.' : activeTab === 'year' ? `My ${selectedYear} plan.` : moreSection === 'home' ? 'More for your growth.' : moreSection === 'pulse' ? 'See your progress, section by section.' : moreSection === 'settings' ? 'Your account, your way.' : 'Your year-by-year story.'}
              </h2>
            </div>
            <span className="planner-scripture">PROVERBS 16:3</span>
          </div>}
          <fieldset className="planner-fields" disabled={!isMoreTab && (!dataReady || !isOnline)}>
            {activeTab === 'life' && renderLife()}
            {activeTab === 'growth' && renderGrowth()}
            {activeTab === 'year' && renderYear()}
            {activeTab === 'more' && moreSection === 'home' && renderMore()}
            {activeTab === 'more' && moreSection === 'pulse' && renderPulse()}
            {activeTab === 'more' && moreSection === 'history' && renderHistory()}
            {activeTab === 'more' && moreSection === 'settings' && renderSettings()}
          </fieldset>
          {!isMoreTab && <p className="planner-offline-footnote">Your answers are private to your account. This planner saves as you write.</p>}
        </div>
      )}

      {session && !successStep && (
        <nav className="planner-bottom-nav" aria-label="Planner sections">
          {[
            ['life', 'MY LIFE'],
            ['year', 'CURRENT YEAR'],
            ['growth', 'MY GROWTH'],
            ['more', 'MORE']
          ].map(([tab, title]) => (
            <button type="button" key={tab} className={activeTab === tab ? 'is-active' : ''} disabled={(tab === 'year' && !canOpenCurrentYear) || (tab === 'growth' && !canOpenGrowth)} aria-label={tab === 'year' && !canOpenCurrentYear ? 'Complete and save My Life to unlock Current Year' : tab === 'growth' && !canOpenGrowth ? 'Complete and save Current Year goals to unlock My Growth' : title} onClick={() => { if (tab === 'more') setMoreSection('home'); setActiveTab(tab); window.scrollTo({ top: 0, behavior: 'smooth' }); }} aria-current={activeTab === tab ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                {tab === 'life' && <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1V10Z" />}
                {tab === 'growth' && <path d="M12 21V12m0 5C6.5 17 4 14 4 8c6 0 9 3 8 9Zm0-4c0-6 3-9 8-9 0 6-3 9-8 9Z" />}
                {tab === 'year' && <path d="M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Zm3 8h3m2 0h3m-8 3h3" />}
                {tab === 'more' && <path d="M5 12h.01M12 12h.01M19 12h.01" />}
              </svg>
              <strong>{title}</strong>
            </button>
          ))}
        </nav>
      )}
      {session ? (
        <footer className="planner-footer planner-dashboard-footer">
          <span>A PAZ THRIVING TRIBE RESOURCE <i>·</i> GROW WITH GRACE</span>
          <div className="planner-footer-coach">
            <img src="/image/pic13.png" alt="" aria-hidden="true" />
            <span>Coach Roseline Iraoya</span>
          </div>
          <nav className="planner-social-links" aria-label="PAZ social media">
            {PLANNER_SOCIAL_LINKS.map(([name, url, icon]) => (
              <a key={name} href={url} target="_blank" rel="noopener noreferrer" aria-label={name}>
                <i className={`fa-brands ${icon}`} aria-hidden="true" />
              </a>
            ))}
          </nav>
          <button type="button" onClick={() => setDialog({ type: 'privacy' })}>Privacy &amp; Data Use</button>
        </footer>
      ) : (
        <footer className="planner-footer planner-public-footer">
          <span>A PAZ THRIVING TRIBE RESOURCE <span>·</span> GROW WITH GRACE</span>
          <nav className="planner-social-links" aria-label="PAZ social media">
            {PLANNER_SOCIAL_LINKS.map(([name, url, icon]) => (
              <a key={name} href={url} target="_blank" rel="noopener noreferrer" aria-label={name}>
                <i className={`fa-brands ${icon}`} aria-hidden="true" />
              </a>
            ))}
          </nav>
        </footer>
      )}
      {installHelp && (
        <div className="planner-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setInstallHelp(false); }}>
          <section className="planner-modal planner-install-guide" role="dialog" aria-modal="true" aria-labelledby="planner-install-guide-title">
            <button className="planner-modal-close" type="button" aria-label="Close install instructions" onClick={() => setInstallHelp(false)}>×</button>
            <p className="planner-eyebrow">{isIos ? 'INSTALL ON IPHONE OR IPAD' : 'INSTALL PAZ PLANNER'}</p>
            <h2 id="planner-install-guide-title">{isIos ? 'Add PAZ Planner to your Home Screen' : 'Install PAZ Planner on this device'}</h2>
            {isIos ? (
              <>
                <p>iPhone and iPad do not show an automatic install prompt. Complete these steps in Safari:</p>
                <ol>
                  <li>Open this page in Safari. If it opened inside another app, choose the option to open it in Safari.</li>
                  <li>Tap the Share button in Safari.</li>
                  <li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
                </ol>
              </>
            ) : (
              <p>If no install prompt appeared, use the install icon in Chrome or Edge’s address bar or browser menu. On Android, choose “Install app” or “Add to Home screen”.</p>
            )}
            <div className="planner-modal-actions">
              <button type="button" className="planner-modal-primary" onClick={() => setInstallHelp(false)}>Got it</button>
            </div>
          </section>
        </div>
      )}
      {dialog && (
        <div className="planner-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialog(null); }}>
          <section className={`planner-modal ${dialog.type === 'privacy' ? 'planner-privacy-modal' : ''} ${['profileSettings', 'notificationSettings', 'changePassword'].includes(dialog.type) ? 'planner-settings-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="planner-modal-title">
            <button className="planner-modal-close" type="button" aria-label="Close dialog" onClick={() => setDialog(null)}>×</button>
            {dialog.type === 'privacy' && (
              <div className="planner-privacy-content">
                <p className="planner-eyebrow">YOUR DATA, USED WITH CARE</p>
                <h2 id="planner-modal-title">Privacy &amp; Data Use</h2>
                <p>{legalDocuments.privacy.introduction}</p>
                <section>
                  <h3>Your planner information</h3>
                  <p>Your name, gender, any saved pronoun preferences, profile photo (including a Google account photo when available), reflections, annual plans, goals, milestone dates and progress statuses are stored with your account so the planner can save and restore your work.</p>
                  <p>PAZ uses this information to provide the planner features. It is not sold. Please avoid adding details you would not want stored in an online account.</p>
                </section>
                <section>
                  <h3>Device notifications</h3>
                  <p>If you enable notifications, the planner stores this device’s push subscription and time zone to deliver reminders at about 9 a.m. local time. Reminder messages may include a goal or milestone title and are delivered through your browser or device push service. Due items are repeated weekly until marked Achieved. Use the bell menu or Account settings to turn notifications off on this device.</p>
                </section>
                {legalDocuments.privacy.sections.map((section) => (
                  <section key={section.title}>
                    <h3>{section.title}</h3>
                    {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                  </section>
                ))}
              </div>
            )}
            {dialog.type === 'profileSettings' && (
              <>
                <p className="planner-eyebrow">YOUR PROFILE</p>
                <h2 id="planner-modal-title">Profile details</h2>
                <div className="planner-profile-photo">
                  {renderProfileAvatar('planner-avatar planner-avatar-large')}
                  <div><strong>Profile photo</strong><span>JPG, PNG or WebP · up to 5 MB</span></div>
                </div>
                <input className="planner-photo-input" ref={profilePhotoInputRef} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a profile photo" onChange={updateProfilePhoto} />
                <button type="button" className="planner-menu-action secondary" disabled={profilePhotoBusy} onClick={() => profilePhotoInputRef.current?.click()}>
                  {profilePhotoBusy ? 'Updating photo…' : 'Change profile photo'}
                </button>
                {profilePhotoError && <p className="planner-alert" role="alert">{profilePhotoError}</p>}
                <div className="planner-profile-details">
                  <p><strong>Account name</strong><span>{accountName}</span></p>
                  <p><strong>Email</strong><span>{session?.user?.email || 'No email on this account'}</span></p>
                </div>
                <p>Your name and gender for your plan can be reviewed or changed in My Life.</p>
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Close</button>
                  <button type="button" className="planner-modal-primary" onClick={() => { setDialog(null); setActiveTab('life'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit My Life</button>
                </div>
              </>
            )}
            {dialog.type === 'notificationSettings' && (
              <>
                <p className="planner-eyebrow">REMINDERS THAT FOLLOW YOUR PACE</p>
                <h2 id="planner-modal-title">Device notifications</h2>
                <p>{pushStatus === 'enabled' ? 'Reminders are enabled on this device.' : 'Get weekly check-ins and goal or milestone deadline reminders, even when the planner is closed.'}</p>
                <p><strong>Browser permission:</strong> {notificationPermission}</p>
                {pushMessage && <p className={pushStatus === 'error' ? 'planner-alert' : ''} role={pushStatus === 'error' ? 'alert' : 'status'}>{pushMessage}</p>}
                {notificationPermission === 'denied' && (
                  <div className="planner-notification-help">
                    <strong>Notifications are blocked in your browser.</strong>
                    <p>Open this site’s permissions from your browser or device settings, change Notifications to Allow, then return here and try again. A website cannot reopen a permission prompt after it has been blocked.</p>
                  </div>
                )}
                {!pushSupported && <p>Device notifications are not supported by this browser or are not available until you sign in.</p>}
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Close</button>
                  {session && pushSupported && (
                    <button type="button" className="planner-modal-primary" onClick={toggleDeviceNotifications} disabled={pushBusy || pushStatus === 'checking' || (pushStatus === 'error' && !pushPublicKey)}>
                      {pushBusy ? 'Updating…' : pushStatus === 'enabled' ? 'Turn off notifications' : notificationPermission === 'denied' ? 'Check permission again' : 'Enable notifications'}
                    </button>
                  )}
                </div>
              </>
            )}
            {dialog.type === 'changePassword' && (
              <form onSubmit={updateAccountPassword}>
                <p className="planner-eyebrow">ACCOUNT SECURITY</p>
                <h2 id="planner-modal-title">Change your password.</h2>
                <p>Use at least 12 characters for your new password.</p>
                <label className="planner-field">
                  <span>New password</span>
                  <input type="password" autoComplete="new-password" minLength={12} required value={passwordDraft.password} onChange={(event) => setPasswordDraft((current) => ({ ...current, password: event.target.value }))} />
                </label>
                <label className="planner-field">
                  <span>Confirm new password</span>
                  <input type="password" autoComplete="new-password" minLength={12} required value={passwordDraft.confirmation} onChange={(event) => setPasswordDraft((current) => ({ ...current, confirmation: event.target.value }))} />
                </label>
                {passwordError && <p className="planner-alert" role="alert">{passwordError}</p>}
                {passwordSuccess && <p className="planner-success-note" role="status">{passwordSuccess}</p>}
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Close</button>
                  <button type="submit" className="planner-modal-primary" disabled={passwordBusy}>{passwordBusy ? 'Updating…' : 'Update password'}</button>
                </div>
              </form>
            )}
            {dialog.type === 'newYear' && (
              <form onSubmit={startAnnualPlan}>
                <p className="planner-eyebrow">A FRESH PAGE</p>
                <h2 id="planner-modal-title">Make a plan for another year.</h2>
                <p>Every year gets its own private reflections, goals and commitments.</p>
                <label className="planner-field">
                  <span>Plan year</span>
                  <input type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={yearDraft} onChange={(event) => setYearDraft(event.target.value)} />
                </label>
                {authError && <p className="planner-alert" role="alert">{authError}</p>}
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Cancel</button>
                  <button type="submit" className="planner-modal-primary">Open this plan</button>
                </div>
              </form>
            )}
            {dialog.type === 'removeGoal' && (
              <>
                <p className="planner-eyebrow">EDIT YOUR PLAN</p>
                <h2 id="planner-modal-title">Remove this goal?</h2>
                <p>This goal will be removed from your {selectedYear} plan.</p>
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Keep goal</button>
                  <button type="button" className="planner-modal-danger" onClick={removeGoal}>Remove goal</button>
                </div>
              </>
            )}
            {dialog.type === 'signOut' && (
              <>
                <p className="planner-eyebrow">YOUR PLANNER IS SAVED</p>
                <h2 id="planner-modal-title">Sign out of your account?</h2>
                <p>Your annual plans are saved securely in your account. You can sign back in anytime.</p>
                {authError && <p className="planner-alert" role="alert">{authError}</p>}
                <div className="planner-modal-actions">
                  <button type="button" className="planner-modal-secondary" onClick={() => setDialog(null)}>Stay here</button>
                  <button type="button" className="planner-modal-primary" onClick={signOut} disabled={authBusy}>{authBusy ? 'Signing out…' : 'Sign out'}</button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {session && dataReady && plannerGuideStep
        && (plannerGuideStage === 'robot'
          || (plannerGuideStage === 'closed' && readPlannerPreference(PLANNER_GUIDE_SEEN_KEY_PREFIX, userId))) && (
        <>
          <p className="planner-mentor-tip" role="status" aria-live="polite">
            {PLANNER_MENTOR_TIPS[mentorTipIndex]}
          </p>
          <button
            type="button"
            className="planner-mentor-robot"
            aria-label="Open Mentor Charles guidance"
            onClick={openPlannerGuide}
          >
            <img src="/mentor-charles-robot.png" alt="" />
          </button>
        </>
      )}
      {session && dataReady && plannerGuideStep && plannerGuideStage === 'guide' && (
        <aside className="planner-mentor-guide" aria-label="Mentor Charles planner guidance">
          <button type="button" className="planner-mentor-close" aria-label="Close Mentor Charles guidance" onClick={closePlannerGuide}>×</button>
          <img className="planner-mentor-avatar" src="/mentor-charles-robot.png" alt="" />
          <p className="planner-eyebrow">YOUR PAZ GUIDE · {selectedYear}</p>
          <h2>Let’s work on {plannerGuideStep.title}.</h2>
          <p>{plannerGuideStep.message}</p>
          <div className="planner-mentor-actions">
            <button type="button" className="planner-modal-primary" onClick={continuePlannerGuide}>{plannerGuideStep.action}</button>
            <button type="button" className="planner-modal-secondary" onClick={closePlannerGuide}>Not now</button>
          </div>
        </aside>
      )}
      {notificationPromptOpen && session && (
        <div className="planner-modal-backdrop planner-notification-prompt-backdrop">
          <section className="planner-modal planner-notification-prompt" role="dialog" aria-modal="true" aria-labelledby="planner-notification-prompt-title">
            <button type="button" className="planner-modal-close" aria-label="Close notification information" onClick={() => setNotificationPromptOpen(false)}>×</button>
            <img src="/mentor-charles-robot.png" alt="" />
            <p className="planner-eyebrow">A GENTLE NUDGE FROM MENTOR CHARLES</p>
            <h2 id="planner-notification-prompt-title">Would a reminder help?</h2>
            <p>With your permission, Mentor Charles can send weekly check-ins and goal or milestone deadline reminders, even when the planner is closed. You can change notification settings anytime.</p>
            {notificationPermission === 'denied' && (
              <div className="planner-notification-help">
                <strong>Notifications are blocked in your browser.</strong>
                <p>Allow notifications in this site’s browser or device settings first. A website cannot reopen a permission prompt after it has been blocked.</p>
              </div>
            )}
            <div className="planner-modal-actions">
              <button type="button" className="planner-modal-secondary" onClick={() => setNotificationPromptOpen(false)}>Not now</button>
              {notificationPermission !== 'denied' && (
                <button type="button" className="planner-modal-primary" onClick={enableNotificationsFromPrompt} disabled={pushBusy || pushStatus === 'checking' || !pushSupported || !pushPublicKey}>
                  {pushBusy ? 'Enabling…' : 'Enable reminders'}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

export default PlannerPage;

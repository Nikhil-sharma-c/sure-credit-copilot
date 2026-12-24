export type AccountType = 'credit_card' | 'personal_loan' | 'home_loan' | 'business_loan' | 'bnpl';

export type AccountStatus = 'open' | 'closed';

export interface Account {
  id: string;
  lender: string;
  product: string;
  last4: string;
  type: AccountType;
  status: AccountStatus;
  sanctioned: number;
  balance: number;
  apr: number;
  dpd: number;
  overdue: number;
  openedMonths: number;
  isSecured?: boolean;
  /** Credit cards only: days from today until the next statement is generated. */
  statementInDays?: number;
  emi?: number;
  remainingMonths?: number;
}

export interface OfferTier {
  minScore: number;
  apr: number;
  label: string;
}

export interface RefinanceGoal {
  kind: 'refinance';
  accountId: string;
  label: string;
  shortLabel: string;
  tiers: OfferTier[];
  targetScore: number;
  targetPromise: string;
  feeNote: string;
}

export interface Persona {
  /** MongoDB profile id (owned by the signed-in user). */
  id: string;
  slug?: string;
  name: string;
  firstName: string;
  initials: string;
  age: number;
  city: string;
  role: string;
  monthlyIncome: number;
  /** Bank savings, FD and mutual funds. Not reported to bureaus. */
  savingsInr?: number;
  itrFiled?: boolean;
  /** Income or net profit declared in the latest ITR. Zero when no ITR is filed. */
  declaredAnnualIncomeInr?: number;
  gstRegistered?: boolean;
  /** Annual GST turnover. Zero when not registered. */
  gstAnnualTurnoverInr?: number;
  profileTag: string;
  profileNote: string;
  accent: 'lime' | 'sky' | 'peach';
  targetScore: number;
  targetWhy: string;
  inquiries: number;
  accounts: Account[];
  goal: RefinanceGoal;
  reportText: string;
  reportFileName: string;
  reportSummary: string;
  guardNote: string;
}

export type TabId = 'overview' | 'simulator' | 'paydown' | 'guard' | 'audit' | 'ask' | 'account' | 'admin';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  cta?: { label: string; tab: TabId; cash?: number; extraPaydown?: number };
  /** Present on assistant messages: live Gemini answer or built-in fallback. */
  source?: 'gemini' | 'local';
  note?: string;
  createdAt?: string;
}

export type UserRole = 'user' | 'admin';

export interface UserQuota {
  dailyLimit: number;
  usedToday: number;
  remaining: number;
}

export interface UserUsage {
  chatMessagesToday: number;
  chatMessagesTotal: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  simulationsRun: number;
  reportsScanned: number;
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  dob: string;
  mobile: string;
  panMasked: string;
  addressLine1: string;
  addressLine2: string;
  addressLine3: string;
  role: UserRole;
  isDemo: boolean;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  usage: UserUsage;
  quota: UserQuota;
}

export interface AuthResponse {
  accessToken: string;
  user: User;
  profiles: Persona[];
}

export interface RegisterPayload {
  fullName: string;
  email: string;
  password: string;
  dob: string;
  mobile: string;
  pan: string;
  addressLine1: string;
  addressLine2?: string;
  addressLine3?: string;
}

export interface UpdateMePayload {
  fullName?: string;
  dob?: string;
  mobile?: string;
  pan?: string;
  addressLine1?: string;
  addressLine2?: string;
  addressLine3?: string;
}

export interface UserEvent {
  id: string;
  category: string;
  action: string;
  status: 'success' | 'failure' | 'denied';
  summary: string;
  createdAt: string;
}

export interface ChatSendResponse {
  message: ChatMessage;
  usage: { promptTokens: number; completionTokens: number; estimatedCostUsd: number };
  provider: string;
  model: string;
  toolCalls: string[];
  quota: UserQuota;
}

export interface AdminEvent {
  id: string;
  userId: string | null;
  actorEmail: string;
  actorRole: string;
  category: string;
  action: string;
  status: 'success' | 'failure' | 'denied';
  resource: string;
  summary: string;
  metadata: Record<string, unknown>;
  ip: string;
  createdAt: string;
}

export interface AdminAccounting {
  generatedAt: string;
  summary: {
    totalUsers: number;
    activeUsers: number;
    adminUsers: number;
    demoUsers: number;
    totalEvents: number;
    eventsLast24h: number;
    loginsLast24h: number;
    failedLoginsLast24h: number;
    deniedLast24h: number;
    chatMessagesToday: number;
    chatMessagesTotal: number;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
    simulationsRun: number;
    reportsScanned: number;
    pricing: { inputUsdPerMillion: number; outputUsdPerMillion: number };
  };
  categoryBreakdown: Array<{ category: string; count: number }>;
  daily: Array<{ date: string; chat: number; other: number }>;
  users: User[];
  recentEvents: AdminEvent[];
}

export interface ReportAccount {
  id: string;
  lender: string;
  product: string;
  last4: string;
  kind: string;
  status: 'OPEN' | 'CLOSED';
  sanctioned: number;
  balance: number;
  dpd: number;
  opened: string;
  closed?: string;
  remarks: string;
  raw: string;
}

export interface ParsedReport {
  bureau: string;
  reportDate: string;
  name: string;
  score: number;
  accounts: ReportAccount[];
}

export type IssueCategory = 'ghost_loan' | 'late_mark' | 'duplicate' | 'settled' | 'limit_breach';

export interface AuditIssue {
  id: string;
  accountId: string;
  category: IssueCategory;
  severity: 'high' | 'medium' | 'low';
  title: string;
  reported: string;
  correct: string;
  why: string;
  remedy: string;
  points: number;
  confidence: number;
}

export interface AuditSession {
  report: ParsedReport;
  issues: AuditIssue[];
  selectedIds: string[];
  source: string;
  isSample: boolean;
}

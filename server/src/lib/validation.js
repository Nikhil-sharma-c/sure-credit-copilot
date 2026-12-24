import { z } from 'zod';

const TODAY = () => new Date();

const nameField = z
  .string()
  .trim()
  .min(2, 'Enter your full name.')
  .max(80, 'Name is too long.')
  .regex(/^[\p{L}][\p{L} .'-]*$/u, 'Use letters, spaces, dots, apostrophes or hyphens only.');

const emailField = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);

const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be 72 characters or fewer.')
  .regex(/[A-Za-z]/, 'Password must include a letter.')
  .regex(/\d/, 'Password must include a number.');

const dobField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date format YYYY-MM-DD for date of birth.')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Enter a real date of birth.')
  .refine((value) => {
    const dob = new Date(`${value}T00:00:00Z`);
    return dob <= TODAY();
  }, 'Date of birth cannot be in the future.')
  .refine((value) => {
    const dob = new Date(`${value}T00:00:00Z`);
    return ageOn(dob, TODAY()) >= 18;
  }, 'You must be at least 18 years old.')
  .refine((value) => {
    const dob = new Date(`${value}T00:00:00Z`);
    return ageOn(dob, TODAY()) <= 110;
  }, 'Check the year of birth.');

const mobileField = z
  .string()
  .trim()
  .transform((value) => {
    const digits = value.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    return digits;
  })
  .refine((value) => /^[6-9]\d{9}$/.test(value), 'Enter a 10-digit Indian mobile number.');

const panField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN must look like ABCDE1234F.')
  .refine((value) => value[3] === 'P', 'The 4th PAN character must be P for an individual.');

const addressRequired = z.string().trim().min(5, 'Address line 1 is required.').max(120, 'Keep the address under 120 characters.');
const addressOptional = z
  .string()
  .trim()
  .max(120, 'Keep the address under 120 characters.')
  .optional()
  .default('');

// On PATCH, an omitted optional line must stay omitted (no default), so an empty
// request is still rejected as "nothing to update".
const addressOptionalUpdate = z
  .string()
  .trim()
  .max(120, 'Keep the address under 120 characters.')
  .optional();

export const registerSchema = z.object({
  fullName: nameField,
  email: emailField,
  password: passwordField,
  dob: dobField,
  mobile: mobileField,
  pan: panField,
  addressLine1: addressRequired,
  addressLine2: addressOptional,
  addressLine3: addressOptional,
});

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Enter your password.').max(72),
});

export const updateMeSchema = z
  .object({
    fullName: nameField.optional(),
    dob: dobField.optional(),
    mobile: mobileField.optional(),
    pan: panField.optional(),
    addressLine1: addressRequired.optional(),
    addressLine2: addressOptionalUpdate,
    addressLine3: addressOptionalUpdate,
  })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to update.');

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(72),
  newPassword: passwordField,
});

export const deleteMeSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm.').max(72),
});

export const chatSchema = z.object({
  profileId: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid profile id.'),
  message: z.string().trim().min(1, 'Type a question first.').max(1000, 'Keep the question under 1000 characters.'),
});

export const ACCEPTED_EVENTS = {
  'simulation.run': z.object({
    profileId: z.string().regex(/^[a-f0-9]{24}$/i),
    extraPaydown: z.number().min(0).max(10_000_000),
    hardInquiry: z.boolean(),
  }),
  'offer.requested': z.object({
    profileId: z.string().regex(/^[a-f0-9]{24}$/i),
    label: z.string().trim().max(60),
    apr: z.number().min(0).max(60),
  }),
  'report.scanned': z.object({
    profileId: z.string().regex(/^[a-f0-9]{24}$/i),
    isSample: z.boolean(),
    issues: z.number().int().min(0).max(50),
  }),
  'dispute.letter_copied': z.object({
    profileId: z.string().regex(/^[a-f0-9]{24}$/i),
    selected: z.number().int().min(0).max(50),
  }),
};

export const eventSchema = z.object({
  action: z.enum(Object.keys(ACCEPTED_EVENTS)),
  payload: z.record(z.unknown()).default({}),
});

export const adminUserUpdateSchema = z
  .object({
    role: z.enum(['user', 'admin']).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update.');

export function ageOn(dob, now) {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
}

export function formatZodError(error) {
  const fields = {};
  for (const issue of error.issues) {
    const key = issue.path[0] ?? '_form';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

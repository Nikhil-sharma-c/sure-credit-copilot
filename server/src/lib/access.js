import mongoose from 'mongoose';
import { CreditProfile } from '../models/CreditProfile.js';
import { ApiError } from './http.js';
import { logEvent } from './accounting.js';

export const isObjectId = (value) => typeof value === 'string' && mongoose.isValidObjectId(value);

/**
 * Authorization gate for credit profiles and chat history.
 * Owners may access their own profiles; admins may access any profile.
 */
export const loadOwnedProfile = async (req, profileId, { action = 'profile.read' } = {}) => {
  if (!isObjectId(profileId)) throw new ApiError(400, 'INVALID_ID', 'Invalid profile id.');
  const profile = await CreditProfile.findById(profileId);
  if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Profile not found.');
  const isOwner = String(profile.userId) === req.user.id;
  const isAdmin = req.user.role === 'admin';
  if (!isOwner && !isAdmin) {
    await logEvent({
      req,
      user: req.user.doc,
      category: 'security',
      action: 'authorization.denied',
      status: 'denied',
      resource: `profile:${profileId}`,
      summary: `Blocked cross-account profile access (${action})`,
    });
    throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this profile.');
  }
  return profile;
};

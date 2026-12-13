// The details every saver must give (owner, Nov 2026: photo, gender, date of birth and where they live; plus an
// emergency contact). A normal online sign-up gives them at once. A Spin & Win winner opens a slim account (name,
// phone, email, password) to withdraw their prize, and gives these only when they want to start saving
// (Customer.detailsPending; src/app/customer/finish-account). Both paths use this one check so they can't drift.
import { validateDob, validateGender, type Gender } from './customer-fields'
import { validateResidence } from './residence'
import { validatePhoto } from './photo'
import { canonicalPhone } from './phone'

export type CustomerDetails = {
  address: string; dob: Date; gender: Gender
  country: string; state: string | null; lga: string | null; city: string | null
  bvn: string | null; nokName: string; nokRelation: string; nokPhone: string; photoUrl: string
}

type Result = { ok: true; value: CustomerDetails } | { ok: false; error: string }
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Checks the saver details. `ownPhone` is the customer's own number (canonical), which the emergency contact can't share. */
export function validateCustomerDetails(input: Record<string, unknown>, ownPhone: string, now: Date = new Date()): Result {
  const address = text(input.address)
  const nokName = text(input.nokName)
  const nokRelation = text(input.nokRelation)
  const rawNokPhone = text(input.nokPhone)
  if (!address || !nokName || !nokRelation || !rawNokPhone) return { ok: false, error: 'Missing required fields' }
  const nokPhone = canonicalPhone(rawNokPhone)
  if (!nokPhone) return { ok: false, error: 'Enter a valid phone number for your emergency contact.' }
  if (address.length < 8) return { ok: false, error: 'Address must be at least 8 characters' }
  if (nokPhone === ownPhone) return { ok: false, error: "Emergency contact's phone must be different from the customer's" }
  // A photo of the customer is required (owner, Nov 2026); validatePhoto alone lets an empty one through.
  const photoUrl = input.photoUrl
  if (typeof photoUrl !== 'string' || !photoUrl) return { ok: false, error: 'Take a photo of your face to continue.' }
  const photo = validatePhoto(photoUrl)
  if (!photo.ok) return photo
  const dob = validateDob(input.dob, now)
  if (!dob.ok) return dob
  const gender = validateGender(input.gender)
  if (!gender.ok) return gender
  const residence = validateResidence({ country: input.country, state: input.state, lga: input.lga, city: input.city })
  if (!residence.ok) return residence
  const bvn = text(input.bvn)
  if (bvn && !/^\d{11}$/.test(bvn)) return { ok: false, error: 'BVN must be 11 digits' }
  return {
    ok: true,
    value: {
      address, dob: dob.value, gender: gender.value, ...residence.value,
      bvn: bvn || null, nokName, nokRelation, nokPhone, photoUrl,
    },
  }
}

import { apiFetch, type GetToken } from "./client";
import type { AdminOrganiserRecord, OrganiserRecord } from "./types";

/**
 * The banner library (docs/architecture/organiser-profiles.md, "Banner library"): default cover
 * images admins upload for hosts to pick from. Picking one copies it into the
 * host's cover, so a banner deleted or hidden later never changes a host's page.
 */

/** A banner as hosts see it. Its image URLs are public while it's visible. */
export interface LibraryCover {
  id: string;
  /** Shown under it. 1–60 characters. */
  name: string;
  /** Describes the image. 1–200 characters. */
  altText: string;
  /** 2240 × 640 WebP: `/api/cover-library/{id}/image?v=…`. */
  imageUrl: string;
  /** 1120 × 320. */
  smallUrl: string;
}

/** A banner as admins see it. */
export interface AdminLibraryCover extends LibraryCover {
  /** Hidden from hosts' picker (hosts already using it keep it). */
  hidden: boolean;
  /** How many hosts' banners are copies of it. */
  usedBy: number;
}

export interface AdminLibrary {
  /** False until the database migration is applied: nothing can be added yet. */
  setUp: boolean;
  items: AdminLibraryCover[];
}

export interface CoverChoices<T extends LibraryCover = LibraryCover> {
  items: T[];
  /** The banner the host's current banner was copied from, if it still is. */
  chosenId: string | null;
}

export const MAX_LIBRARY_COVERS = 24;
export const MAX_LIBRARY_COVER_NAME = 60;
export const MAX_LIBRARY_COVER_ALT = 200;
/** ApiError `code` of a 503 before the migration is applied. */
export const LIBRARY_UNAVAILABLE_CODE = "cover_library_unavailable";

const coverPath = (id: string) => `/admin/cover-library/${encodeURIComponent(id)}`;

/** Every banner, in order. ApiError 403. */
export async function adminGetCoverLibrary(getToken: GetToken) {
  return apiFetch<AdminLibrary>("/admin/cover-library", { token: await getToken() });
}

/**
 * Adds a banner: the image as-is (JPEG, PNG or WebP, at most 4 MB; cropped to
 * 7:2 by the server). ApiError 400 (`fieldErrors.name`, `.altText`, `.cover`),
 * 409 (`code: "library_full"`), 413, 429, 503.
 */
export async function adminAddLibraryCover(image: Blob, name: string, altText: string, getToken: GetToken) {
  const query = new URLSearchParams({ name, altText });
  return apiFetch<AdminLibrary>(`/admin/cover-library?${query}`, { method: "POST", body: image, token: await getToken() });
}

/** A banner's name, alt text and whether hosts see it. ApiError 400, 404, 503. */
export async function adminUpdateLibraryCover(
  id: string,
  update: { name: string; altText: string; hidden: boolean },
  getToken: GetToken,
) {
  return apiFetch<AdminLibrary>(coverPath(id), { method: "PATCH", body: update, token: await getToken() });
}

/** Moves a banner one place up or down. ApiError 404, 503. */
export async function adminMoveLibraryCover(id: string, direction: "up" | "down", getToken: GetToken) {
  return apiFetch<AdminLibrary>(`${coverPath(id)}/move`, { method: "POST", body: { direction }, token: await getToken() });
}

/** Deletes a banner; hosts using it keep theirs. ApiError 404, 503. */
export async function adminDeleteLibraryCover(id: string, getToken: GetToken) {
  return apiFetch<AdminLibrary>(coverPath(id), { method: "DELETE", token: await getToken() });
}

/** The visible banners and which one the caller's banner is. Empty before the migration. ApiError 404 (no organiser). */
export async function getMyCoverChoices(getToken: GetToken) {
  return apiFetch<CoverChoices>("/organisers/me/cover-choices", { token: await getToken() });
}

/** Sets the caller's banner to a visible library one. ApiError 403, 404 (gone or hidden), 409, 429, 503. */
export async function pickLibraryCover(libraryCoverId: string, getToken: GetToken) {
  return apiFetch<OrganiserRecord>("/organisers/me/cover/library", {
    method: "PUT",
    body: { libraryCoverId },
    token: await getToken(),
  });
}

/** Every banner (hidden ones marked) and which one an organiser's banner is. ApiError 403, 404. */
export async function adminGetOrganiserCoverChoices(organiserId: string, getToken: GetToken) {
  return apiFetch<CoverChoices<AdminLibraryCover>>(`/admin/organisers/${encodeURIComponent(organiserId)}/cover-choices`, {
    token: await getToken(),
  });
}

/** Sets an approved organiser's banner to a library one (logged as the team's edit). ApiError 404, 409, 503. */
export async function adminSetOrganiserLibraryCover(organiserId: string, libraryCoverId: string, getToken: GetToken) {
  return apiFetch<AdminOrganiserRecord>(`/admin/organisers/${encodeURIComponent(organiserId)}/cover/library`, {
    method: "POST",
    body: { libraryCoverId },
    token: await getToken(),
  });
}

/** Uploads an approved organiser's banner, replacing theirs. ApiError 400 (`fieldErrors.cover`), 404, 409, 413, 429, 503. */
export async function adminUploadOrganiserCover(organiserId: string, image: Blob, getToken: GetToken) {
  return apiFetch<AdminOrganiserRecord>(`/admin/organisers/${encodeURIComponent(organiserId)}/cover`, {
    method: "POST",
    body: image,
    token: await getToken(),
  });
}

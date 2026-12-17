const PROPERTY_TYPES = new Set([
  "Bungalow / House",
  "Apartment / Flat",
  "Plot",
  "Commercial"
]);
const PURPOSES = new Set(["sell", "rent_out"]);
const EDITABLE_FIELDS = new Set([
  "title",
  "purpose",
  "property_type",
  "area",
  "price",
  "size",
  "contact_number",
  "description",
  "image_url"
]);

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

function requiredText(value, field, maxLength) {
  if (typeof value !== "string") {
    throw new ValidationError(`${field} is required.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be between 1 and ${maxLength} characters.`);
  }
  return trimmed;
}

function optionalText(value, field, maxLength) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters.`);
  }
  return value.trim() || null;
}

function validImageUrl(value) {
  if (value === undefined || value === null || value === "") return null;
  const imageUrl = requiredText(value, "Image URL", 2048);
  if (/^(\/?assets\/)[\w./() -]+$/i.test(imageUrl) && !imageUrl.includes("..")) {
    return imageUrl;
  }
  try {
    const url = new URL(imageUrl);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // Report the same validation error for malformed or unsafe URLs.
  }
  throw new ValidationError("Image URL must use HTTP or HTTPS, or point to a local asset.");
}

function validatePropertyPayload(payload, { partial = false } = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("A property object is required.");
  }
  const keys = Object.keys(payload);
  const unknown = keys.find((key) => !EDITABLE_FIELDS.has(key));
  if (unknown) throw new ValidationError(`Unsupported property field: ${unknown}.`);
  if (partial && keys.length === 0) {
    throw new ValidationError("Provide at least one property field to update.");
  }

  const result = {};
  const textFields = [
    ["title", "Title", 160],
    ["area", "Area", 180],
    ["size", "Size", 120],
    ["contact_number", "Contact number", 40]
  ];
  for (const [field, label, maxLength] of textFields) {
    if (!partial || Object.hasOwn(payload, field)) {
      result[field] = requiredText(payload[field], label, maxLength);
    }
  }

  if (!partial || Object.hasOwn(payload, "purpose")) {
    if (!PURPOSES.has(payload.purpose)) {
      throw new ValidationError("Purpose must be sell or rent_out.");
    }
    result.purpose = payload.purpose;
  }
  if (!partial || Object.hasOwn(payload, "property_type")) {
    if (!PROPERTY_TYPES.has(payload.property_type)) {
      throw new ValidationError("Choose a supported property type.");
    }
    result.property_type = payload.property_type;
  }
  if (!partial || Object.hasOwn(payload, "price")) {
    const price = Number(payload.price);
    if (!Number.isFinite(price) || price <= 0 || price > 1000000000000000) {
      throw new ValidationError("Price must be a positive PKR amount.");
    }
    result.price = price;
  }

  if (!partial || Object.hasOwn(payload, "description")) {
    result.description = optionalText(payload.description, "Description", 5000) ?? null;
  }
  if (!partial || Object.hasOwn(payload, "image_url")) {
    result.image_url = validImageUrl(payload.image_url);
  }
  return result;
}

module.exports = { ValidationError, validatePropertyPayload };

import { isObjectId, notifications, toObjectId, users } from "../db.js";

const VALID_ROLES = new Set(["seeker", "recruiter", "admin"]);

function normalizeRecipientId(recipient) {
  if (!recipient) return null;
  if (typeof recipient === "string") {
    return isObjectId(recipient) ? toObjectId(recipient) : null;
  }
  return recipient;
}

export async function createNotification({
  recipient,
  recipientRole,
  title,
  message,
  type,
  link = null,
  dedupeKey = null,
}) {
  try {
    const recipientId = normalizeRecipientId(recipient);
    if (!recipientId || !VALID_ROLES.has(recipientRole)) return null;
    if (typeof title !== "string" || !title.trim()) return null;
    if (typeof message !== "string" || !message.trim()) return null;

    const now = new Date();
    const doc = {
      recipient: recipientId,
      recipientRole,
      title: title.trim().slice(0, 120),
      message: message.trim().slice(0, 300),
      type: typeof type === "string" && type.trim() ? type.trim() : "system",
      link: typeof link === "string" && link.trim() ? link.trim() : null,
      isRead: false,
      createdAt: now,
      updatedAt: now,
    };

    if (typeof dedupeKey === "string" && dedupeKey.trim()) {
      const cleanKey = dedupeKey.trim().slice(0, 160);
      await notifications.updateOne(
        { recipient: recipientId, dedupeKey: cleanKey },
        { $setOnInsert: { ...doc, dedupeKey: cleanKey } },
        { upsert: true },
      );
      return true;
    }

    await notifications.insertOne(doc);
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    console.error("Failed to create notification:", err?.message || err);
    return false;
  }
}

export async function notifyAdmins({
  title,
  message,
  type,
  link = null,
  dedupeKeyPrefix = null,
}) {
  try {
    const adminDocs = await users
      .find({ role: "admin" }, { projection: { _id: 1 } })
      .toArray();
    if (adminDocs.length === 0) return;

    await Promise.all(
      adminDocs.map((admin) =>
        createNotification({
          recipient: admin._id,
          recipientRole: "admin",
          title,
          message,
          type,
          link,
          dedupeKey: dedupeKeyPrefix
            ? `${dedupeKeyPrefix}:${admin._id.toString()}`
            : null,
        }),
      ),
    );
  } catch (err) {
    console.error("Failed to notify admins:", err?.message || err);
  }
}

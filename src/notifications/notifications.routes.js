import { Router } from "express";
import { z } from "zod";

import { isObjectId, notifications, toObjectId } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";

const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

function serializeNotification(doc) {
  return {
    id: doc._id.toString(),
    recipientRole: doc.recipientRole,
    title: doc.title,
    message: doc.message,
    type: doc.type,
    link: doc.link ?? null,
    isRead: Boolean(doc.isRead),
    createdAt:
      doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : new Date().toISOString(),
  };
}

function buildUserFilter(req) {
  const filter = { recipient: toObjectId(req.user.id) };
  if (req.user.role !== "admin") {
    filter.recipientRole = { $ne: "admin" };
  }
  return filter;
}

async function listNotifications(req, res) {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  const { page, limit } = parsed.data;
  const filter = buildUserFilter(req);

  const [totalItems, unreadCount] = await Promise.all([
    notifications.countDocuments(filter),
    notifications.countDocuments({ ...filter, isRead: false }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  const safePage = Math.min(page, totalPages);

  const docs = await notifications
    .find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((safePage - 1) * limit)
    .limit(limit)
    .toArray();

  res.json({
    notifications: docs.map(serializeNotification),
    unreadCount,
    pagination: {
      page: safePage,
      limit,
      totalItems,
      totalPages,
    },
  });
}

async function getUnreadCount(req, res) {
  const filter = buildUserFilter(req);
  const unreadCount = await notifications.countDocuments({
    ...filter,
    isRead: false,
  });
  res.json({ unreadCount });
}

async function markNotificationRead(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "Notification not found" });
  }

  const filter = {
    ...buildUserFilter(req),
    _id: toObjectId(req.params.id),
  };

  const updated = await notifications.findOneAndUpdate(
    filter,
    { $set: { isRead: true, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) {
    return res.status(404).json({ error: "Notification not found" });
  }

  res.json({ notification: serializeNotification(updated) });
}

async function markAllNotificationsRead(req, res) {
  const filter = {
    ...buildUserFilter(req),
    isRead: false,
  };

  const result = await notifications.updateMany(filter, {
    $set: { isRead: true, updatedAt: new Date() },
  });

  res.json({ updatedCount: result.modifiedCount ?? 0 });
}

async function deleteNotification(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "Notification not found" });
  }

  const filter = {
    ...buildUserFilter(req),
    _id: toObjectId(req.params.id),
  };

  const result = await notifications.deleteOne(filter);
  if (result.deletedCount === 0) {
    return res.status(404).json({ error: "Notification not found" });
  }

  res.status(204).send();
}

notificationsRouter.get("/", listNotifications);
notificationsRouter.get("/unread-count", getUnreadCount);
notificationsRouter.patch("/read-all", markAllNotificationsRead);
notificationsRouter.patch("/:id/read", markNotificationRead);
notificationsRouter.delete("/:id", deleteNotification);

export { notificationsRouter };

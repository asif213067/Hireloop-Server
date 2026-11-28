import { Router } from "express";

import { jobs, payments, users } from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

function formatTransactionCode(payment) {
  const raw =
    payment.stripePaymentIntentId ||
    payment.stripeSessionId ||
    payment._id.toString();
  const clean = String(raw).replace(/[^a-zA-Z0-9]/g, "");
  return `#TXN-${clean.slice(-6).toUpperCase()}`;
}

async function getAdminOverview(req, res) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    totalRecruiters,
    totalCompanies,
    totalJobs,
    revenueAgg,
    users30d,
    recruiters30d,
    jobs30d,
    revenue30dAgg,
    recentPaymentDocs,
  ] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments({ role: "recruiter" }),
    users.countDocuments({ "company.name": { $exists: true, $ne: "" } }),
    jobs.countDocuments({}),
    payments
      .aggregate([
        { $match: { status: "succeeded" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    users.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    users.countDocuments({
      role: "recruiter",
      createdAt: { $gte: thirtyDaysAgo },
    }),
    jobs.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    payments
      .aggregate([
        {
          $match: {
            status: "succeeded",
            createdAt: { $gte: thirtyDaysAgo },
          },
        },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    payments.find({}).sort({ createdAt: -1 }).limit(8).toArray(),
  ]);

  const userIds = recentPaymentDocs
    .map((doc) => doc.userId)
    .filter((id) => Boolean(id));

  const userDocs =
    userIds.length > 0
      ? await users
          .find(
            { _id: { $in: userIds } },
            { projection: { name: 1, email: 1, image: 1, "company.name": 1 } },
          )
          .toArray()
      : [];

  const userById = new Map(userDocs.map((doc) => [doc._id.toString(), doc]));

  const recentTransactions = recentPaymentDocs.map((doc) => {
    const owner = doc.userId ? userById.get(doc.userId.toString()) : null;
    const email = owner?.email || doc.customerEmail || "Unknown user";
    const name = owner?.name || email;
    return {
      id: doc._id.toString(),
      transactionId: formatTransactionCode(doc),
      userName: name,
      userEmail: email,
      userImage: owner?.image ?? null,
      companyName: owner?.company?.name || "",
      planName: doc.planName || "Hireloop Pro",
      amountCents: typeof doc.amount === "number" ? doc.amount : 0,
      currency: typeof doc.currency === "string" ? doc.currency : "usd",
      status: typeof doc.status === "string" ? doc.status : "pending",
      createdAt:
        doc.createdAt instanceof Date
          ? doc.createdAt.toISOString()
          : new Date().toISOString(),
    };
  });

  res.json({
    summary: {
      totalUsers,
      totalRecruiters,
      totalCompanies,
      totalJobs,
      platformRevenueCents: revenueAgg[0]?.total ?? 0,
      last30Days: {
        users: users30d,
        recruiters: recruiters30d,
        jobs: jobs30d,
        revenueCents: revenue30dAgg[0]?.total ?? 0,
      },
    },
    recentTransactions,
  });
}

adminRouter.get("/overview", getAdminOverview);

export { adminRouter };

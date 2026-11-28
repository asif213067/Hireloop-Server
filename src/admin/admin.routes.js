import { Router } from "express";
import { z } from "zod";

import {
  applications,
  isObjectId,
  jobs,
  payments,
  savedJobs,
  toObjectId,
  users,
} from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

const ADMIN_DEFAULT_PAGE_SIZE = 15;

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(ADMIN_DEFAULT_PAGE_SIZE),
});

function formatTransactionCode(payment) {
  const raw =
    payment.stripePaymentIntentId ||
    payment.stripeSessionId ||
    payment._id.toString();
  const clean = String(raw).replace(/[^a-zA-Z0-9]/g, "");
  return `TXN-${clean.slice(-8).toUpperCase()}`;
}

function formatPlanLabel(payment) {
  const interval =
    typeof payment.billingInterval === "string"
      ? payment.billingInterval.toLowerCase()
      : "";
  const rawName =
    typeof payment.planName === "string" ? payment.planName.toLowerCase() : "";

  if (interval === "yearly" || rawName.includes("yearly")) {
    return "Pro Yearly";
  }
  if (interval === "monthly" || rawName.includes("monthly")) {
    return "Pro Monthly";
  }
  return payment.planName || "Pro";
}

async function serializeAdminTransactions(paymentDocs) {
  const userIds = paymentDocs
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

  return paymentDocs.map((doc) => {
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
      planName: formatPlanLabel(doc),
      paymentMethod:
        typeof doc.paymentMethod === "string" && doc.paymentMethod.trim()
          ? doc.paymentMethod.trim()
          : "Stripe",
      amountCents: typeof doc.amount === "number" ? doc.amount : 0,
      currency: typeof doc.currency === "string" ? doc.currency : "usd",
      status: typeof doc.status === "string" ? doc.status : "pending",
      createdAt:
        doc.createdAt instanceof Date
          ? doc.createdAt.toISOString()
          : new Date().toISOString(),
    };
  });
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
    payments.find({}).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);

  const recentTransactions = await serializeAdminTransactions(recentPaymentDocs);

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

const userRoleFilterSchema = z.enum(["all", "seeker", "recruiter"]).default("all");
const updateRoleSchema = z.object({ role: z.enum(["seeker", "recruiter"]) }).strict();
const updateStatusSchema = z.object({ suspended: z.boolean() }).strict();

function serializeAdminUser(doc) {
  const role = ["seeker", "recruiter", "admin"].includes(doc.role)
    ? doc.role
    : "seeker";
  return {
    id: doc._id.toString(),
    name: typeof doc.name === "string" && doc.name.trim() ? doc.name : "Unnamed User",
    email: typeof doc.email === "string" ? doc.email : "",
    image: doc.image ?? null,
    role,
    suspended: Boolean(doc.suspended),
    createdAt:
      doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : new Date().toISOString(),
  };
}

async function listAdminUsers(req, res) {
  const parsedRole = userRoleFilterSchema.safeParse(req.query.role);
  if (!parsedRole.success) {
    return res.status(400).json({ error: "Invalid role filter" });
  }

  const parsedPage = paginationQuerySchema.safeParse(req.query);
  if (!parsedPage.success) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  const { page, pageSize } = parsedPage.data;
  const roleFilter = parsedRole.data;
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const query = {};
  if (roleFilter === "recruiter") {
    query.role = "recruiter";
  } else if (roleFilter === "seeker") {
    query.$or = [
      { role: "seeker" },
      { role: { $exists: false } },
      { role: null },
    ];
  }

  const [
    totalActiveUsers,
    totalRecruiters,
    suspendedAccounts,
    newSignups24h,
    totalUsers,
    filteredTotal,
  ] = await Promise.all([
    users.countDocuments({ suspended: { $ne: true } }),
    users.countDocuments({ role: "recruiter" }),
    users.countDocuments({ suspended: true }),
    users.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    users.countDocuments({}),
    users.countDocuments(query),
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const safePage = Math.min(page, totalPages);

  const userDocs = await users
    .find(query, {
      projection: {
        name: 1,
        email: 1,
        image: 1,
        role: 1,
        suspended: 1,
        createdAt: 1,
      },
    })
    .sort({ createdAt: -1 })
    .skip((safePage - 1) * pageSize)
    .limit(pageSize)
    .toArray();

  res.json({
    summary: {
      totalUsers,
      totalActiveUsers,
      totalRecruiters,
      suspendedAccounts,
      newSignups24h,
    },
    pagination: {
      page: safePage,
      pageSize,
      totalItems: filteredTotal,
      totalPages,
    },
    users: userDocs.map(serializeAdminUser),
  });
}

async function updateAdminUserRole(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "User not found" });
  }
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: "You cannot change your own role" });
  }

  const parsed = updateRoleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid role" });
  }

  const updated = await users.findOneAndUpdate(
    { _id: toObjectId(req.params.id), role: { $ne: "admin" } },
    { $set: { role: parsed.data.role, updatedAt: new Date() } },
    {
      returnDocument: "after",
      projection: {
        name: 1,
        email: 1,
        image: 1,
        role: 1,
        suspended: 1,
        createdAt: 1,
      },
    },
  );
  if (!updated) {
    return res.status(404).json({ error: "User not found" });
  }

  res.json({ user: serializeAdminUser(updated) });
}

async function updateAdminUserStatus(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "User not found" });
  }
  if (req.params.id === req.user.id) {
    return res
      .status(400)
      .json({ error: "You cannot suspend your own account" });
  }

  const parsed = updateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid status" });
  }

  const updated = await users.findOneAndUpdate(
    { _id: toObjectId(req.params.id), role: { $ne: "admin" } },
    { $set: { suspended: parsed.data.suspended, updatedAt: new Date() } },
    {
      returnDocument: "after",
      projection: {
        name: 1,
        email: 1,
        image: 1,
        role: 1,
        suspended: 1,
        createdAt: 1,
      },
    },
  );
  if (!updated) {
    return res.status(404).json({ error: "User not found" });
  }

  res.json({ user: serializeAdminUser(updated) });
}

async function deleteAdminUser(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "User not found" });
  }
  if (req.params.id === req.user.id) {
    return res
      .status(400)
      .json({ error: "You cannot delete your own account" });
  }

  const result = await users.deleteOne({
    _id: toObjectId(req.params.id),
    role: { $ne: "admin" },
  });
  if (result.deletedCount === 0) {
    return res.status(404).json({ error: "User not found" });
  }

  res.status(204).send();
}

const jobStatusFilterSchema = z.enum(["all", "active", "closed"]).default("all");

function startOfTodayUtc() {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return today;
}

async function listAdminJobs(req, res) {
  const parsedStatus = jobStatusFilterSchema.safeParse(req.query.status);
  if (!parsedStatus.success) {
    return res.status(400).json({ error: "Invalid status filter" });
  }

  const parsedPage = paginationQuerySchema.safeParse(req.query);
  if (!parsedPage.success) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  const { page, pageSize } = parsedPage.data;
  const statusFilter = parsedStatus.data;
  const categoryFilter =
    typeof req.query.category === "string" && req.query.category.trim() !== ""
      ? req.query.category.trim()
      : "all";

  const todayUtc = startOfTodayUtc();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const activeCondition = {
    status: "published",
    deadline: { $gte: todayUtc },
  };
  const closedCondition = {
    $or: [{ status: { $ne: "published" } }, { deadline: { $lt: todayUtc } }],
  };

  const query = {};
  if (statusFilter === "active") {
    Object.assign(query, activeCondition);
  } else if (statusFilter === "closed") {
    Object.assign(query, closedCondition);
  }
  if (categoryFilter !== "all") {
    query.category = categoryFilter;
  }

  const [
    totalJobs,
    activeCount,
    closedCount,
    totalApplications,
    applications30d,
    jobsWithAppsAgg,
    filteredTotal,
  ] = await Promise.all([
    jobs.countDocuments({}),
    jobs.countDocuments(activeCondition),
    jobs.countDocuments(closedCondition),
    applications.countDocuments({}),
    applications.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    applications.aggregate([{ $group: { _id: "$jobId" } }]).toArray(),
    jobs.countDocuments(query),
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const safePage = Math.min(page, totalPages);

  const jobDocs = await jobs
    .find(query, {
      projection: {
        title: 1,
        companyName: 1,
        category: 1,
        jobType: 1,
        isRemote: 1,
        status: 1,
        deadline: 1,
        createdAt: 1,
      },
    })
    .sort({ createdAt: -1 })
    .skip((safePage - 1) * pageSize)
    .limit(pageSize)
    .toArray();

  const jobsWithApps = jobsWithAppsAgg.length;
  const engagementRate =
    totalJobs > 0 ? Number(((jobsWithApps / totalJobs) * 100).toFixed(1)) : 0;

  // Average days active jobs have been open (or days since posting across jobs)
  const nowMs = Date.now();
  const totalAgeDays = jobDocs.reduce((sum, doc) => {
    const createdMs =
      doc.createdAt instanceof Date ? doc.createdAt.getTime() : nowMs;
    return sum + Math.max(0, (nowMs - createdMs) / (24 * 60 * 60 * 1000));
  }, 0);
  const avgDaysOpen =
    jobDocs.length > 0 ? Math.round(totalAgeDays / jobDocs.length) : 0;

  const list = jobDocs.map((doc) => {
    const isActive =
      doc.status === "published" &&
      doc.deadline instanceof Date &&
      doc.deadline >= todayUtc;

    return {
      id: doc._id.toString(),
      refCode: `HL-${doc._id.toString().slice(-5).toUpperCase()}`,
      title: doc.title,
      companyName: doc.companyName,
      category: doc.category,
      jobType: doc.jobType,
      isRemote: Boolean(doc.isRemote),
      status: isActive ? "active" : "closed",
      createdAt:
        doc.createdAt instanceof Date
          ? doc.createdAt.toISOString()
          : new Date().toISOString(),
    };
  });

  res.json({
    summary: {
      totalJobs,
      activeCount,
      closedCount,
      engagementRate,
      jobsWithApps,
      avgDaysOpen,
      totalApplications,
      applications30d,
    },
    pagination: {
      page: safePage,
      pageSize,
      totalItems: filteredTotal,
      totalPages,
    },
    jobs: list,
  });
}

async function deleteAdminJob(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "Job not found" });
  }

  const jobId = toObjectId(req.params.id);
  const result = await jobs.deleteOne({ _id: jobId });
  if (result.deletedCount === 0) {
    return res.status(404).json({ error: "Job not found" });
  }

  await savedJobs.deleteMany({ jobId });
  res.status(204).send();
}

const companyStatusFilterSchema = z.enum(["all", "active", "suspended"]).default("all");

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function listAdminCompanies(req, res) {
  const parsedStatus = companyStatusFilterSchema.safeParse(req.query.status);
  if (!parsedStatus.success) {
    return res.status(400).json({ error: "Invalid status filter" });
  }

  const parsedPage = paginationQuerySchema.safeParse(req.query);
  if (!parsedPage.success) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  const { page, pageSize } = parsedPage.data;
  const statusFilter = parsedStatus.data;
  const industryFilter =
    typeof req.query.industry === "string" && req.query.industry.trim() !== ""
      ? req.query.industry.trim()
      : "all";
  const search =
    typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";

  const baseCompanyFilter = {
    "company.name": { $exists: true, $ne: "" },
  };
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const query = { ...baseCompanyFilter };
  if (statusFilter === "active") {
    query.suspended = { $ne: true };
  } else if (statusFilter === "suspended") {
    query.suspended = true;
  }
  if (industryFilter !== "all") {
    query["company.industry"] = industryFilter;
  }
  if (search) {
    const regex = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [
      { "company.name": regex },
      { "company.location": regex },
      { name: regex },
      { email: regex },
    ];
  }

  const [
    totalCompanies,
    activeCompanies,
    recentlyAdded,
    companyOwnerIds,
    filteredTotal,
  ] = await Promise.all([
    users.countDocuments(baseCompanyFilter),
    users.countDocuments({ ...baseCompanyFilter, suspended: { $ne: true } }),
    users.countDocuments({
      ...baseCompanyFilter,
      createdAt: { $gte: thirtyDaysAgo },
    }),
    users.distinct("_id", baseCompanyFilter),
    users.countDocuments(query),
  ]);

  const companiesWithJobsList =
    companyOwnerIds.length > 0
      ? await jobs.distinct("recruiterId", {
          recruiterId: { $in: companyOwnerIds },
        })
      : [];

  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const safePage = Math.min(page, totalPages);

  const ownerDocs = await users
    .find(query, {
      projection: {
        name: 1,
        email: 1,
        image: 1,
        suspended: 1,
        createdAt: 1,
        company: 1,
      },
    })
    .sort({ createdAt: -1 })
    .skip((safePage - 1) * pageSize)
    .limit(pageSize)
    .toArray();

  const pageOwnerIds = ownerDocs.map((doc) => doc._id);
  const jobCounts =
    pageOwnerIds.length > 0
      ? await jobs
          .aggregate([
            { $match: { recruiterId: { $in: pageOwnerIds } } },
            { $group: { _id: "$recruiterId", count: { $sum: 1 } } },
          ])
          .toArray()
      : [];

  const jobsCountByOwner = new Map(
    jobCounts.map((row) => [row._id.toString(), row.count]),
  );

  const companies = ownerDocs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.company?.name || "",
    logo: doc.company?.logo || "",
    industry: doc.company?.industry || "",
    size: doc.company?.size || "",
    location: doc.company?.location || "",
    website: doc.company?.website || "",
    description: doc.company?.description || "",
    ownerName: doc.name || "Recruiter",
    ownerEmail: doc.email || "",
    ownerImage: doc.image ?? null,
    suspended: Boolean(doc.suspended),
    jobsCount: jobsCountByOwner.get(doc._id.toString()) ?? 0,
    createdAt:
      doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : new Date().toISOString(),
  }));

  res.json({
    summary: {
      totalCompanies,
      activeCompanies,
      companiesWithJobs: companiesWithJobsList.length,
      recentlyAdded,
    },
    pagination: {
      page: safePage,
      pageSize,
      totalItems: filteredTotal,
      totalPages,
    },
    companies,
  });
}

async function getAdminCompanyDetail(req, res) {
  if (!isObjectId(req.params.id)) {
    return res.status(404).json({ error: "Company not found" });
  }

  const ownerId = toObjectId(req.params.id);
  const doc = await users.findOne(
    { _id: ownerId, "company.name": { $exists: true, $ne: "" } },
    {
      projection: {
        name: 1,
        email: 1,
        image: 1,
        suspended: 1,
        createdAt: 1,
        company: 1,
      },
    },
  );
  if (!doc) {
    return res.status(404).json({ error: "Company not found" });
  }

  const todayUtc = startOfTodayUtc();
  const jobDocs = await jobs
    .find(
      { recruiterId: ownerId },
      {
        projection: {
          title: 1,
          category: 1,
          jobType: 1,
          isRemote: 1,
          status: 1,
          deadline: 1,
          createdAt: 1,
        },
      },
    )
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();

  res.json({
    company: {
      id: doc._id.toString(),
      name: doc.company?.name || "",
      logo: doc.company?.logo || "",
      industry: doc.company?.industry || "",
      size: doc.company?.size || "",
      location: doc.company?.location || "",
      website: doc.company?.website || "",
      description: doc.company?.description || "",
      ownerName: doc.name || "Recruiter",
      ownerEmail: doc.email || "",
      ownerImage: doc.image ?? null,
      suspended: Boolean(doc.suspended),
      jobsCount: jobDocs.length,
      createdAt:
        doc.createdAt instanceof Date
          ? doc.createdAt.toISOString()
          : new Date().toISOString(),
    },
    jobs: jobDocs.map((job) => ({
      id: job._id.toString(),
      title: job.title,
      category: job.category,
      jobType: job.jobType,
      isRemote: Boolean(job.isRemote),
      status:
        job.status === "published" &&
        job.deadline instanceof Date &&
        job.deadline >= todayUtc
          ? "active"
          : "closed",
      createdAt:
        job.createdAt instanceof Date
          ? job.createdAt.toISOString()
          : new Date().toISOString(),
    })),
  });
}

const paymentPlanFilterSchema = z.enum(["all", "monthly", "yearly"]).default("all");

async function listAdminPayments(req, res) {
  const parsedPlan = paymentPlanFilterSchema.safeParse(req.query.plan);
  if (!parsedPlan.success) {
    return res.status(400).json({ error: "Invalid plan filter" });
  }

  const parsedPage = paginationQuerySchema.safeParse(req.query);
  if (!parsedPage.success) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  const { page, pageSize } = parsedPage.data;
  const planFilter = parsedPlan.data;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const query = {};
  if (planFilter === "monthly") {
    query.$or = [
      { billingInterval: "monthly" },
      { planName: { $regex: "monthly", $options: "i" } },
    ];
  } else if (planFilter === "yearly") {
    query.$or = [
      { billingInterval: "yearly" },
      { planName: { $regex: "yearly", $options: "i" } },
    ];
  }

  const [
    totalRevenueAgg,
    monthlyRevenueAgg,
    activeProUsers,
    activeYearlyUsers,
    filteredTotal,
  ] = await Promise.all([
    payments
      .aggregate([
        { $match: { status: "succeeded" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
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
    users.countDocuments({
      "subscription.plan": "pro",
      "subscription.status": "active",
    }),
    users.countDocuments({
      "subscription.plan": "pro",
      "subscription.status": "active",
      "subscription.billingInterval": "yearly",
    }),
    payments.countDocuments(query),
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const safePage = Math.min(page, totalPages);

  const paymentDocs = await payments
    .find(query)
    .sort({ createdAt: -1 })
    .skip((safePage - 1) * pageSize)
    .limit(pageSize)
    .toArray();

  const transactions = await serializeAdminTransactions(paymentDocs);

  res.json({
    summary: {
      totalRevenueCents: totalRevenueAgg[0]?.total ?? 0,
      monthlyRevenueCents: monthlyRevenueAgg[0]?.total ?? 0,
      activeProUsers,
      activeYearlyUsers,
    },
    pagination: {
      page: safePage,
      pageSize,
      totalItems: filteredTotal,
      totalPages,
    },
    transactions,
  });
}

adminRouter.get("/overview", getAdminOverview);
adminRouter.get("/users", listAdminUsers);
adminRouter.patch("/users/:id/role", updateAdminUserRole);
adminRouter.patch("/users/:id/status", updateAdminUserStatus);
adminRouter.delete("/users/:id", deleteAdminUser);
adminRouter.get("/jobs", listAdminJobs);
adminRouter.delete("/jobs/:id", deleteAdminJob);
adminRouter.get("/companies", listAdminCompanies);
adminRouter.get("/companies/:id", getAdminCompanyDetail);
adminRouter.get("/payments", listAdminPayments);

export { adminRouter };

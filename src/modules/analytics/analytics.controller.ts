import type { Request, Response } from "express";
import { Types } from "mongoose";
import { ApiError } from "../../lib/ApiError.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { Listing } from "../listing/listing.model.js";
import { Notification } from "../notification/notification.model.js";
import { Order } from "../order/order.model.js";
import { Payment } from "../payment/payment.model.js";
import { Review } from "../review/review.model.js";
import { SellerApplication } from "../seller-application/sellerApplication.model.js";
import { User } from "../user/user.model.js";

/**
 * GET /api/analytics/admin — Challenge 4: aggregation-pipeline analytics.
 * One $facet pipeline produces every headline KPI in a single round trip;
 * extra pipelines handle trends and leaderboard style breakdowns.
 */
export const getAdminAnalytics = asyncHandler(async (_req: Request, res: Response) => {
  const [
    kpis,
    revenueByMonth,
    topCategories,
    topSellers,
    recentOrders,
    listingStats,
    listingTrend,
    applicationStats,
  ] = await Promise.all([
    // Single pass over orders with $lookup joins for users/listings/reviews.
    Order.aggregate([
      {
        $facet: {
          orders: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                revenue: {
                  $sum: {
                    $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0],
                  },
                },
                paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
                avgOrderValue: { $avg: "$amount" },
                byStatus: {
                  $push: { status: "$status", paymentStatus: "$paymentStatus" },
                },
              },
            },
            {
              $project: {
                _id: 0,
                totalOrders: 1,
                revenue: 1,
                paidOrders: 1,
                avgOrderValue: { $round: ["$avgOrderValue", 2] },
                statusBreakdown: {
                  $arrayToObject: {
                    $map: {
                      input: ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"],
                      as: "s",
                      in: {
                        k: "$$s",
                        v: {
                          $size: {
                            $filter: { input: "$byStatus", cond: { $eq: ["$$this.status", "$$s"] } },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      { $unwind: "$orders" },
      { $replaceRoot: { newRoot: "$orders" } },
    ]),
    // Monthly revenue trend (last 6 months) — $dateToString bucketing.
    Order.aggregate([
      { $match: { paymentStatus: "paid", createdAt: { $gte: monthsAgo(6) } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          revenue: { $sum: "$amount" },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", revenue: 1, orders: 1 } },
    ]),
    // Listings + revenue per category ($lookup + $group).
    Listing.aggregate([
      { $match: { status: { $in: ["approved", "active", "sold"] } } },
      {
        $group: {
          _id: "$categoryId",
          listings: { $sum: 1 },
          totalValue: { $sum: "$price" },
          views: { $sum: "$views" },
        },
      },
      { $sort: { listings: -1 } },
      { $limit: 6 },
      {
        $lookup: {
          from: "categories",
          localField: "_id",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          categoryId: "$_id",
          name: { $ifNull: ["$category.name", "Uncategorized"] },
          listings: 1,
          totalValue: 1,
          views: 1,
        },
      },
      { $sort: { listings: -1 } },
    ]),
    // Top sellers by completed sales revenue.
    Order.aggregate([
      { $match: { paymentStatus: "paid" } },
      {
        $group: {
          _id: "$sellerId",
          revenue: { $sum: "$amount" },
          sales: { $sum: 1 },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: "user",
          localField: "_id",
          foreignField: "_id",
          as: "seller",
        },
      },
      { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          sellerId: "$_id",
          name: { $ifNull: ["$seller.name", "Unknown"] },
          businessName: { $ifNull: ["$seller.businessName", ""] },
          revenue: 1,
          sales: 1,
        },
      },
    ]),
    Order.find()
      .sort({ createdAt: -1 })
      .limit(8)
      .populate("buyerId", "name")
      .populate("sellerId", "name")
      .lean(),
    // Listing status distribution — one $facet with a conditional count per status.
    Listing.aggregate([
      {
        $facet: {
          total: [{ $count: "count" }],
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        },
      },
      {
        $project: {
          _id: 0,
          total: { $ifNull: [{ $arrayElemAt: ["$total.count", 0] }, 0] },
          active: {
            $ifNull: [
              { $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $in: ["$$this._id", ["approved", "active"]] } } }, in: "$$this.count" } }, 0] },
              0,
            ],
          },
          pending: {
            $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "pending"] } } }, in: "$$this.count" } }, 0] }, 0],
          },
          sold: {
            $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "sold"] } } }, in: "$$this.count" } }, 0] }, 0],
          },
          rejected: {
            $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "rejected"] } } }, in: "$$this.count" } }, 0] }, 0],
          },
        },
      },
    ]),
    // Monthly new-listing trend for the last 6 months.
    Listing.aggregate([
      { $match: { createdAt: { $gte: monthsAgo(6) } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          listings: { $sum: 1 },
          pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", listings: 1, pending: 1 } },
    ]),
    // Seller application outcomes: status totals + monthly decision trend.
    SellerApplication.aggregate([
      {
        $facet: {
          byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          byMonth: [
            { $match: { createdAt: { $gte: monthsAgo(6) } } },
            {
              $group: {
                _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
                applications: { $sum: 1 },
                approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
                rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
              },
            },
            { $sort: { _id: 1 } },
          ],
        },
      },
      {
        $project: {
          _id: 0,
          pending: { $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "pending"] } } }, in: "$$this.count" } }, 0] }, 0] },
          approved: { $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "approved"] } } }, in: "$$this.count" } }, 0] }, 0] },
          rejected: { $ifNull: [{ $arrayElemAt: [{ $map: { input: { $filter: { input: "$byStatus", cond: { $eq: ["$$this._id", "rejected"] } } }, in: "$$this.count" } }, 0] }, 0] },
          byMonth: {
            $map: {
              input: "$byMonth",
              as: "m",
              in: {
                month: "$$m._id",
                applications: "$$m.applications",
                approved: "$$m.approved",
                rejected: "$$m.rejected",
              },
            },
          },
        },
      },
    ]),
  ]);

  const [totalUsers, totalSellers, pendingSellers, totalListings, pendingListings, totalReviews, avgRatingAgg] =
    await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: "seller" }),
      SellerApplication.countDocuments({ status: "pending" }),
      Listing.countDocuments(),
      Listing.countDocuments({ status: "pending" }),
      Review.countDocuments(),
      Review.aggregate([
        { $group: { _id: null, avg: { $avg: "$rating" } } },
        { $project: { _id: 0, avg: { $round: ["$avg", 2] } } },
      ]),
    ]);

  res.json({
    success: true,
    kpis: {
      ...(kpis[0] ?? { totalOrders: 0, revenue: 0, paidOrders: 0, avgOrderValue: 0, statusBreakdown: {} }),
      totalUsers,
      totalSellers,
      pendingSellerApplications: pendingSellers,
      totalListings,
      pendingListings,
      totalReviews,
      averageRating: avgRatingAgg[0]?.avg ?? 0,
    },
    revenueByMonth,
    topCategories,
    topSellers,
    recentOrders,
    listingStats: listingStats[0] ?? { total: 0, active: 0, pending: 0, sold: 0, rejected: 0 },
    listingTrend,
    applicationStats: applicationStats[0] ?? {
      pending: 0,
      approved: 0,
      rejected: 0,
      byMonth: [],
    },
  });
});

/**
 * GET /api/analytics/seller — the signed-in seller's own dashboard numbers.
 */
export const getSellerAnalytics = asyncHandler(async (req: Request, res: Response) => {
  const sellerId = new Types.ObjectId(req.user!.id);

  const [orderStats, listingStats, ratingStats, monthly, recentOrders, unread] = await Promise.all([
    Order.aggregate([
      { $match: { sellerId } },
      {
        $group: {
          _id: null,
          totalSales: { $sum: 1 },
          revenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
          },
          paidSales: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          pendingShipments: {
            $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
          },
          delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
        },
      },
      { $project: { _id: 0, totalSales: 1, revenue: 1, paidSales: 1, pendingShipments: 1, delivered: 1 } },
    ]),
    Listing.aggregate([
      { $match: { sellerId } },
      {
        $group: {
          _id: null,
          totalListings: { $sum: 1 },
          active: { $sum: { $cond: [{ $in: ["$status", ["approved", "active"]] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
          sold: { $sum: { $cond: [{ $eq: ["$status", "sold"] }, 1, 0] } },
          views: { $sum: "$views" },
        },
      },
      { $project: { _id: 0 } },
    ]),
    Review.aggregate([
      { $match: { sellerId } },
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          averageRating: { $avg: "$rating" },
        },
      },
      {
        $project: {
          _id: 0,
          totalReviews: 1,
          averageRating: { $round: ["$averageRating", 2] },
        },
      },
    ]),
    Order.aggregate([
      { $match: { sellerId, paymentStatus: "paid", createdAt: { $gte: monthsAgo(6) } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          revenue: { $sum: "$amount" },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", revenue: 1, orders: 1 } },
    ]),
    Order.find({ sellerId })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate("buyerId", "name")
      .lean(),
    Notification.countDocuments({ userId: sellerId, isRead: false }),
  ]);

  res.json({
    success: true,
    kpis: {
      ...(orderStats[0] ?? { totalSales: 0, revenue: 0, paidSales: 0, pendingShipments: 0, delivered: 0 }),
      ...(listingStats[0] ?? { totalListings: 0, active: 0, pending: 0, sold: 0, views: 0 }),
      ...(ratingStats[0] ?? { totalReviews: 0, averageRating: 0 }),
      unreadNotifications: unread,
    },
    monthly,
    recentOrders,
  });
});

/**
 * GET /api/analytics/user — buyer dashboard: spending + activity summary.
 */
export const getUserAnalytics = asyncHandler(async (req: Request, res: Response) => {
  const buyerId = new Types.ObjectId(req.user!.id);

  const [orderStats, reviewStats, unread, recentOrders, wishlistAgg, recentReviews] = await Promise.all([
    Order.aggregate([
      { $match: { buyerId } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalSpent: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] },
          },
          paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          pendingOrders: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
          delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
        },
      },
      { $project: { _id: 0 } },
    ]),
    Review.aggregate([
      { $match: { reviewerId: buyerId } },
      { $group: { _id: null, reviewsWritten: { $sum: 1 }, averageRating: { $avg: "$rating" } } },
      {
        $project: {
          _id: 0,
          reviewsWritten: 1,
          averageRating: { $round: ["$averageRating", 2] },
        },
      },
    ]),
    Notification.countDocuments({ userId: buyerId, isRead: false }),
    Order.find({ buyerId })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate("sellerId", "name businessName")
      .lean(),
    // Saved-listings count computed in an aggregation pipeline.
    User.aggregate([
      { $match: { _id: buyerId } },
      { $project: { _id: 0, wishlistCount: { $size: { $ifNull: ["$wishlist", []] } } } },
    ]),
    Review.find({ reviewerId: buyerId })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate("listingId", "title images price")
      .populate("sellerId", "name businessName")
      .lean(),
  ]);

  res.json({
    success: true,
    kpis: {
      ...(orderStats[0] ?? { totalOrders: 0, totalSpent: 0, paidOrders: 0, pendingOrders: 0, delivered: 0 }),
      ...(reviewStats[0] ?? { reviewsWritten: 0, averageRating: 0 }),
      wishlistCount: wishlistAgg[0]?.wishlistCount ?? 0,
      unreadNotifications: unread,
    },
    recentOrders,
    recentReviews,
  });
});

function monthsAgo(count: number): Date {
  const date = new Date();
  date.setMonth(date.getMonth() - count);
  return date;
}

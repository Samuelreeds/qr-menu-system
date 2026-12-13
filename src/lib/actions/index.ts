// src/lib/actions/index.ts
// Server actions, grouped by topic. Import from '@/lib/actions' as before.

export {
  verifySuperAdmin,
  checkIsAdmin,
} from './auth';
export {
  getCategories,
  getProducts,
  getBanners,
  addBanner,
  deleteBanner,
  softDeleteBanner,
  undoDeleteBanner,
  reorderBanners,
  createCategory,
  updateCategory,
  deleteCategory,
  createProduct,
  updateProduct,
  toggleProductSoldOut,
  deleteProduct,
} from './menu';
export {
  getShopSettings,
  updateShopIdentity,
  updateShopBranding,
  updateShopSocials,
  forceRevalidateAction,
} from './shop-settings';
export {
  createInvite,
  deleteInvite,
  listInvites,
  toggleShopStatus,
  updateShopPlan,
  updateShopLimits,
  deleteShop,
  softDeleteShop,
  restoreShop,
  deleteUser,
  superAdminDeleteProduct,
  superAdminDeleteProducts,
  listShopProductsForModeration,
  createPlan,
  updatePlan,
  togglePlanStatus,
  createSuperAdminUser,
} from './superadmin';
export {
  importMenuData,
  executeMenuImport,
} from './menu-import';
export {
  validateInviteToken,
  registerShopFromInvite,
  requestPasswordReset,
  resetPassword,
  registerPublicShop,
  ensureDemoAccountExists,
} from './registration';
export {
  createPosOrder,
  updateOrderStatus,
  deleteOrder,
  createPrintJob,
  completeTableOrder,
  settleUnpaidOrder,
  createTestPrintJob,
} from './orders';
export {
  getInventory,
  adjustStockAction,
  createIngredient,
  deleteInventoryItem,
  executeInventoryImport,
} from './inventory';
export {
  getTeamMembers,
  createTeamMember,
  updateTeamMemberRole,
  deleteTeamMember,
  getUserActivity,
} from './team';
export {
  getToppings,
  createTopping,
  updateTopping,
  deleteTopping,
} from './toppings';
export {
  getCurrentShift,
  openShift,
  closeShift,
} from './shifts';
export {
  submitGateOrder,
  getGateOrderStatus,
  getGateOrderingState,
  setGateOrdering,
  setTableOrdering,
  getLatestGateOrder,
} from './gate';

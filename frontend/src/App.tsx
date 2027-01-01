import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation, Navigate, useNavigate } from 'react-router-dom';
import { PosPage } from './pages/PosPage';
import { CustomerDisplayPage } from './pages/CustomerDisplayPage';
import { LoginPage } from './pages/LoginPage';

import { AppSidebar } from './components/AppSidebar';
import { usePosStore } from './stores/pos.store';
import { offlinePosEngine, offlinePosPreviewEnabled } from './services/offline-pos.service';
import { licensingApi, LicenseStatus } from './api/licensing';
import { ActivationPage } from './pages/ActivationPage';
import { ProtectedRoute } from './components/ProtectedRoute';
import { getCurrentUser, getUserRole } from './utils/permissions';
import { usePlatformBrand } from './hooks/usePlatformBrand';
import { trackScreenNavigation, installGlobalAuditHeaders } from './utils/audit-tracker';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';

const BranchStockReportPage = React.lazy(() => import('./pages/reports/BranchStockReportPage').then(m => ({ default: m.BranchStockReportPage })));
const CustomerStatementPage = React.lazy(() => import('./pages/CustomerStatementPage').then(m => ({ default: m.CustomerStatementPage })));
const CustomersPage = React.lazy(() => import('./pages/CustomersPage').then(m => ({ default: m.CustomersPage })));
const OpticalFiles = React.lazy(() => import('./pages/OpticalFiles').then(m => ({ default: m.OpticalFiles })));
const OpticalPage = React.lazy(() => import('./pages/OpticalPage').then(m => ({ default: m.OpticalPage })));
const UsersPage = React.lazy(() => import('./pages/UsersPage').then(m => ({ default: m.UsersPage })));
const SettingsPage = React.lazy(() => import('./pages/settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const CompaniesPage = React.lazy(() => import('./pages/CompaniesPage').then(m => ({ default: m.CompaniesPage })));
const BranchesPage = React.lazy(() => import('./pages/BranchesPage').then(m => ({ default: m.BranchesPage })));
const ShiftsPage = React.lazy(() => import('./pages/ShiftsPage').then(m => ({ default: m.ShiftsPage })));
const SalesInvoicesPage = React.lazy(() => import('./pages/SalesInvoicesPage').then(m => ({ default: m.SalesInvoicesPage })));
const PurchaseRequestsPage = React.lazy(() => import('./pages/PurchaseRequestsPage').then(m => ({ default: m.PurchaseRequestsPage })));
const PurchasingOrdersPage = React.lazy(() => import('./pages/PurchasingOrdersPage').then(m => ({ default: m.PurchasingOrdersPage })));
const SuppliersPage = React.lazy(() => import('./pages/SuppliersPage').then(m => ({ default: m.SuppliersPage })));
const JournalEntriesPage = React.lazy(() => import('./pages/JournalEntriesPage').then(m => ({ default: m.JournalEntriesPage })));
const AccountsPage = React.lazy(() => import('./pages/AccountsPage').then(m => ({ default: m.AccountsPage })));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const ExpensesPage = React.lazy(() => import('./pages/ExpensesPage').then(m => ({ default: m.ExpensesPage })));
const ReceiptsPage = React.lazy(() => import('./pages/ReceiptsPage').then(m => ({ default: m.ReceiptsPage })));
const ReturnsPage = React.lazy(() => import('./pages/ReturnsPage').then(m => ({ default: m.ReturnsPage })));
const MedicinesPage = React.lazy(() => import('./pages/MedicinesPage').then(m => ({ default: m.MedicinesPage })));
const BatchesPage = React.lazy(() => import('./pages/BatchesPage').then(m => ({ default: m.BatchesPage })));
const TransfersPage = React.lazy(() => import('./pages/TransfersPage').then(m => ({ default: m.TransfersPage })));
const StockCountPage = React.lazy(() => import('./pages/StockCountPage').then(m => ({ default: m.StockCountPage })));
const CountSheetPage = React.lazy(() => import('./pages/CountSheetPage').then(m => ({ default: m.CountSheetPage })));
const OpeningBalancePage = React.lazy(() => import('./pages/opening-balance/OpeningBalancePage').then(m => ({ default: m.OpeningBalancePage })));
const OpeningBalanceDetailsPage = React.lazy(() => import('./pages/opening-balance/OpeningBalanceDetailsPage').then(m => ({ default: m.OpeningBalanceDetailsPage })));
const AccountingReportsPage = React.lazy(() => import('./pages/AccountingReportsPage').then(m => ({ default: m.AccountingReportsPage })));
const FiscalYearsPage = React.lazy(() => import('./pages/accounting/FiscalYearsPage').then(m => ({ default: m.FiscalYearsPage })));
const AuditLogsPage = React.lazy(() => import('./pages/AuditLogsPage').then(m => ({ default: m.AuditLogsPage })));
const BalanceSheetPage = React.lazy(() => import('./pages/reports/balance-sheet/BalanceSheetPage').then(m => ({ default: m.BalanceSheetPage })));
const ReportsHubPage = React.lazy(() => import('./pages/reports/ReportsHubPage').then(m => ({ default: m.ReportsHubPage })));
const AgingReportPage = React.lazy(() => import('./pages/reports/aging/AgingReportPage').then(m => ({ default: m.AgingReportPage })));
const StockMovementPage = React.lazy(() => import('./pages/reports/stock-movement/StockMovementPage').then(m => ({ default: m.StockMovementPage })));
const ItemCardReportPage = React.lazy(() => import('./pages/reports/ItemCardReportPage').then(m => ({ default: m.ItemCardReportPage })));
const DailySalesPage = React.lazy(() => import('./pages/reports/daily-sales/DailySalesPage').then(m => ({ default: m.DailySalesPage })));

// مكون التغليف الرئيسي الذي يعرض السايدبار مع الصفحات الإدارية ونقاط البيع
const MainLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = React.useState(false);
  const { companyBrand } = usePlatformBrand();

  // إغلاق القائمة الجانبية تلقائياً على الجوال/التابلت عند الانتقال لصفحة جديدة
  useEffect(() => {
    setIsMobileSidebarOpen(false);
    installGlobalAuditHeaders();
    trackScreenNavigation(location.pathname);
  }, [location.pathname]);

  // اختصار عالمي لفتح شاشة البيع F4 من أي شاشة في النظام
  useEffect(() => {
    const handleGlobalF4 = (e: KeyboardEvent) => {
      if (e.key === 'F4' && !location.pathname.startsWith('/pos')) {
        e.preventDefault();
        navigate('/pos');
      }
    };
    window.addEventListener('keydown', handleGlobalF4);
    return () => window.removeEventListener('keydown', handleGlobalF4);
  }, [location.pathname, navigate]);

  return (
    <div className="flex flex-col lg:flex-row min-h-screen lg:h-screen w-full lg:w-screen lg:overflow-hidden bg-[#F4F6F8]" dir="rtl">
      {/* شريط علوي مدمج للهواتف والتابلت لفتح القائمة الجانبية */}
      <div className="sticky top-0 flex lg:hidden items-center justify-between bg-[#582949] text-white px-4 py-2.5 shadow-md shrink-0 z-30">
        <button
          type="button"
          onClick={() => setIsMobileSidebarOpen(true)}
          className="flex items-center gap-2 rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-bold transition"
          aria-label="فتح القائمة"
        >
          <span className="text-base leading-none">☰</span>
          <span>القائمة</span>
        </button>
        <div className="flex items-center gap-2">
          <span className="font-black text-sm tracking-wide">{companyBrand.displayName}</span>
          <img src={companyBrand.logoUrl || '/logo.png'} alt="Logo" className="w-7 h-7 rounded-lg object-cover border border-white/20" />
        </div>
      </div>

      {/* خلفية معتمة عند فتح القائمة على الجوال أو التابلت */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] z-40 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      <AppSidebar
        mobileOpen={isMobileSidebarOpen}
        onMobileClose={() => setIsMobileSidebarOpen(false)}
      />
      <main className="flex-1 min-h-0 w-full lg:h-full lg:overflow-y-auto overflow-x-hidden">
        {children}
      </main>
    </div>
  );
};

// صفحة مؤقتة للأقسام قيد التطوير
const UnderConstructionPage: React.FC<{ title: string; icon: string }> = ({ title, icon }) => (
  <div className="flex h-full flex-col items-center justify-center p-8 text-center" dir="rtl">
    <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-3xl bg-[#582949]/10 text-4xl shadow-inner">
      {icon}
    </div>
    <h2 className="text-2xl font-black text-[#582949]">{title}</h2>
    <p className="mt-2 text-sm text-slate-500 max-w-md">
      هذا القسم مجهز في قاعدة البيانات ونواة النظام الخلفي (Backend & Database) ويتم استعراض واجهته قريباً.
    </p>
    <a
      href="/"
      className="mt-6 rounded-xl bg-[#00A8A8] px-6 py-2.5 text-xs font-bold text-white shadow hover:bg-[#009292] transition"
    >
      العودة للرئيسية
    </a>
  </div>
);

// توجيه الصفحة الرئيسية بناءً على دور المستخدم
const HomeRoute: React.FC = () => {
  const role = getUserRole();
  if (role === 'CASHIER') {
    return <Navigate to="/pos" replace />;
  }
  if (role === 'INVENTORY' || role === 'STORE_KEEPER') {
    return <Navigate to="/medicines" replace />;
  }
  return <Navigate to="/dashboard" replace />;
};

const AppRoutes: React.FC = () => {
  const location = useLocation();
  const { initSession, branchId, cashierId, activeShiftId } = usePosStore();

  const [licenseStatus, setLicenseStatus] = React.useState<LicenseStatus | null>(null);
  const [loadingLicense, setLoadingLicense] = React.useState(true);
  const [licenseNetworkUnavailable, setLicenseNetworkUnavailable] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    let checkId = 0;
    const checkLicense = async () => {
      const requestId = ++checkId;
      try {
        const status = await licensingApi.getStatus();
        if (!active || requestId !== checkId) return;
        setLicenseStatus(status);
        setLicenseNetworkUnavailable(false);
        offlinePosEngine.rememberLicenseCheck(status);
      } catch (error) {
        if (!active || requestId !== checkId) return;
        const networkError = error instanceof Error && !('response' in error && error.response);
        setLicenseNetworkUnavailable(networkError);
        if (networkError) offlinePosEngine.markNetworkUnavailable();
        setLicenseStatus({
          isActivated: false,
          hwid: 'تعذر الاتصال بالخادم',
          error: 'يرجى التأكد من تشغيل خادم MadarCore Backend',
        });
      } finally {
        if (active && requestId === checkId) setLoadingLicense(false);
      }
    };
    void checkLicense();
    window.addEventListener('online', checkLicense);
    return () => {
      active = false;
      window.removeEventListener('online', checkLicense);
    };
  }, []);

  // Let users type during cold startup. No credentials are sent before activation.
  if (location.pathname === '/login' && (loadingLicense || licenseStatus?.isActivated)) {
    return <LoginPage checkingLicense={loadingLicense} />;
  }

  if (loadingLicense) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-900 text-white font-sans" dir="rtl">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-violet-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-slate-300">جاري فحص ترخيص النظام...</p>
        </div>
      </div>
    );
  }

  // إذا لم يكن النظام مفعلاً على هذا الجهاز، حظر كل الشاشات وعرض شاشة التفعيل فقط
  const userForOfflinePos = getCurrentUser();
  const canOpenOfflinePos = offlinePosPreviewEnabled && licenseNetworkUnavailable &&
    /^\/pos\/?$/.test(location.pathname) && !!userForOfflinePos?.branchId &&
    offlinePosEngine.hasRecentLicenseCheck() &&
    !!offlinePosEngine.getOfflineShift(userForOfflinePos.id, userForOfflinePos.branchId);
  if (!licenseStatus?.isActivated && !canOpenOfflinePos) {
    return (
      <ActivationPage
        initialStatus={licenseStatus!}
        onActivated={(newStatus) => setLicenseStatus(newStatus)}
      />
    );
  }

  // شاشة الدخول وشاشة العميل تفتحان منفصلتين بدون سايدبار

  if (location.pathname === '/customer-screen') {
    return <CustomerDisplayPage />;
  }

  // إذا لم يكن هناك مستخدم مسجل دخول، التوجيه لصفحة الدخول فوراً
  const currentUser = getCurrentUser();
  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  return (
    <MainLayout>
      <React.Suspense fallback={<div role="status" dir="rtl" className="p-6">جارٍ تحميل الشاشة…</div>}>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/settings" element={
          <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
            <SettingsPage />
          </ProtectedRoute>
        } />

        <Route path="/optical/files" element={
          <ProtectedRoute allowedRoles={['SUPER_ADMIN','COMPANY_ADMIN','BRANCH_MANAGER']}>
            <OpticalFiles />
          </ProtectedRoute>
        } />
        <Route path="/optical" element={
          <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
            <OpticalPage />
          </ProtectedRoute>
        } />
        {/* نقاط البيع والمبيعات */}
        <Route
          path="/pos"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <PosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/pos/held"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <PosPage />
            </ProtectedRoute>
          }
        />

        {/* فواتير المبيعات والورديات */}
        <Route
          path="/sales/invoices"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER', 'ACCOUNTANT']}>
              <SalesInvoicesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/invoices"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER', 'ACCOUNTANT']}>
              <SalesInvoicesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/shifts"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER', 'ACCOUNTANT']}>
              <ShiftsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/sales/returns"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <ReturnsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/returns"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <ReturnsPage />
            </ProtectedRoute>
          }
        />

        {/* المشتريات والموردين */}
        <Route path="/purchasing/requests" element={
          <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'ACCOUNTANT']}>
            <PurchaseRequestsPage />
          </ProtectedRoute>
        } />
        <Route
          path="/purchasing/orders"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT']}>
              <PurchasingOrdersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/purchasing/receive"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT']}>
              <PurchasingOrdersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/suppliers"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT']}>
              <SuppliersPage />
            </ProtectedRoute>
          }
        />

        {/* إدارة الشركات والفروع */}
        <Route
          path="/companies"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN']}>
              <CompaniesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/branches"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN']}>
              <BranchesPage />
            </ProtectedRoute>
          }
        />

        {/* المستخدمين والأمان */}
        <Route
          path="/users"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN']}>
              <UsersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/users-management"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN']}>
              <UsersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit-logs"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER']}>
              <AuditLogsPage />
            </ProtectedRoute>
          }
        />

        {/* التقارير والعملاء */}
        <Route
          path="/customers"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <CustomersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/statement"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'CASHIER']}>
              <CustomerStatementPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/statement"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'CASHIER']}>
              <CustomerStatementPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/customer-statement"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'CASHIER']}>
              <CustomerStatementPage />
            </ProtectedRoute>
          }
        />

        {/* المخزون والأدوية */}
        <Route
          path="/medicines"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT', 'CASHIER']}>
              <MedicinesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/batches"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT', 'CASHIER']}>
              <BatchesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/transfers"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER', 'ACCOUNTANT']}>
              <TransfersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/stock-count"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER']}>
              <StockCountPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/stock-count/:id"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'INVENTORY', 'STORE_KEEPER']}>
              <CountSheetPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/opening-balance"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <OpeningBalancePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/opening-balance/:id"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <OpeningBalanceDetailsPage />
            </ProtectedRoute>
          }
        />

        {/* التقارير ومركز التقارير الموحد */}
        <Route
          path="/reports"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ReportsHubPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/hub"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ReportsHubPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/trial-balance"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AccountingReportsPage defaultTab="trial-balance" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/general-ledger"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AccountingReportsPage defaultTab="general-ledger" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/income-statement"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AccountingReportsPage defaultTab="income-statement" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/balance-sheet"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <BalanceSheetPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/aging"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AgingReportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/customers-aging"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AgingReportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/suppliers-aging"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AgingReportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/branch-stock"
          element={<ProtectedRoute allowedRoles={['SUPER_ADMIN','COMPANY_ADMIN','BRANCH_MANAGER','ACCOUNTANT','INVENTORY','STORE_KEEPER']}><BranchStockReportPage /></ProtectedRoute>}
        />
        <Route
          path="/reports/item-card"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'INVENTORY', 'STORE_KEEPER']}>
              <ItemCardReportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/stock-card"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'INVENTORY', 'STORE_KEEPER']}>
              <ItemCardReportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/stock-movement"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'INVENTORY', 'STORE_KEEPER']}>
              <StockMovementPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports/daily-sales"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'CASHIER']}>
              <DailySalesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/reports/balance-sheet"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <BalanceSheetPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/reports"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <AccountingReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/fiscal-years"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT']}>
              <FiscalYearsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/ledger"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT']}>
              <JournalEntriesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ledger"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT']}>
              <JournalEntriesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/accounts"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT']}>
              <AccountsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounts"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT']}>
              <AccountsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/expenses"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ExpensesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/expenses"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ExpensesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/receipts"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ReceiptsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/accounting/receipts"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <ReceiptsPage />
            </ProtectedRoute>
          }
        />

        {/* لوحة تحكم المدير */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute allowedRoles={['SUPER_ADMIN', 'COMPANY_ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT']}>
              <DashboardPage />
            </ProtectedRoute>
          }
        />

        {/* المسار الافتراضي لأي رابط غير معروف */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </React.Suspense>
    </MainLayout>
  );
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <AppRoutes />
      <PwaInstallPrompt />
    </BrowserRouter>
  );
};

export default App;

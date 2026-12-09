import { Outlet, createFileRoute, useLocation } from "@tanstack/react-router";
import { BackfillSheet } from "../components/backfill-sheet";
import { RunSelectionProvider } from "../components/run-selection";

import type { UserStatus } from "../lib/api-types";
import { ConsentScreen } from "../components/consent-screen";
import { Landscape } from "../components/landscape";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { SignInScreen } from "../components/sign-in-screen";
import { Route as RootRoute } from "./__root";

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user } = RootRoute.useLoaderData();
  const { authError } = RootRoute.useSearch();
  const { pathname } = useLocation();
  const isPublicRoute = pathname === "/";

  if (!user && !isPublicRoute) {
    const isHistoryRoute = pathname === "/history";
    return (
      <SignInScreen
        authError={authError === "AUTH_FAILED"}
        description={
          isHistoryRoute
            ? "เข้าสู่ระบบเพื่อเปิด ดูรายละเอียด และจัดการข้อมูลการวิ่งที่บันทึกไว้"
            : undefined
        }
        eyebrow={isHistoryRoute ? "RUNS / ประวัติการวิ่ง" : undefined}
        title={isHistoryRoute ? "ดูประวัติการวิ่งของคุณ" : undefined}
      />
    );
  }

  if (user && user.status !== "Approved") {
    return <AccountStatusScreen status={user.status} />;
  }

  if (user?.privacyConsentRequired) {
    return <ConsentScreen email={user.email} />;
  }

  return user ? <RunSelectionProvider key={user.id}><Outlet /><BackfillSheet /></RunSelectionProvider> : <Outlet />;
}

function AccountStatusScreen({ status }: { status: Exclude<UserStatus, "Approved"> }) {
  const pending = status === "Pending";
  const reason =
    status === "Rejected" ? "คำขอใช้งานบัญชีนี้ไม่ได้รับการอนุมัติ" : "บัญชีนี้ถูกระงับการใช้งาน";
  return (
    <div className="auth-shell">
      <NavBar title={pending ? "รออนุมัติ" : "บัญชีใช้งานไม่ได้"} />
      <Landscape />
      <div className="auth-body" data-testid="account-status">
        <LargeTitle
          title={pending ? "รออนุมัติ" : "บัญชีนี้ใช้งานไม่ได้"}
          subtitle={`${pending ? "บัญชีของคุณอยู่ระหว่างรอผู้ดูแลอนุมัติ เมื่ออนุมัติแล้วจะเข้าใช้งานได้ทันที" : reason} คุณสามารถออกจากระบบได้จากปุ่มด้านบน`}
          trailing={null}
        />
      </div>
    </div>
  );
}

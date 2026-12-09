import { createFileRoute } from "@tanstack/react-router";
import { LargeTitle } from "../components/large-title";
import { LtProtocol } from "../components/lt-protocol";
import { NavBar } from "../components/nav-bar";
import "../lt.css";

export const Route = createFileRoute("/_authenticated/lt_/protocol")({
  staticData: { parent: { to: "/lt", title: "LT", label: "กลับไปหน้า LT" } },
  component: LtProtocolPage,
});

function LtProtocolPage() {
  return <div className="page-stack lt-page">
    <NavBar title="วิธีเทสต์ LT" />
    <LargeTitle title="วิธีเทสต์ LT" subtitle="วิ่งหนักแต่คุมได้ 30 นาที ใช้ 20 นาทีหลังหาเกณฑ์ความเหนื่อยของคุณ" />
    <LtProtocol />
  </div>;
}

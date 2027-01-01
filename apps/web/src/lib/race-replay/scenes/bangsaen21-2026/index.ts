import type { RaceScene } from "../scene";
import { ARCH, buildArch, buildArchClocks, buildArchFountains, buildArchWords } from "./arch";
import buildings from "./buildings.json?url";
import { buildCape, buildCapePictures, CAPE } from "./cape";
import { buildHeadland, buildHeadlandName, HEADLAND } from "./headland";
import landmarks from "./landmarks.geojson?url";
import { buildLettering, buildRoundabout, ROUNDABOUT } from "./roundabout";
import satellite from "./satellite.jpg?url";
import { buildShrine, SHRINE } from "./shrine";
import terrain from "./terrain.pmtiles?url";
import trees from "./trees.json?url";

const scene: RaceScene = {
  id: "bangsaen21-2026",
  name: "Bangsaen21 2026",
  files: { trees, buildings, landmarks, terrain, satellite },
  satelliteCorners: [[100.80, 13.42], [101.00, 13.42], [101.00, 13.20], [100.80, 13.20]],
  credits: [
    "© OpenStreetMap contributors (openstreetmap.org/copyright), Overture Maps Foundation · Google Open Buildings (ODbL) · Microsoft · Protomaps",
    "© Mapterhorn · produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
    "Canopy height: Meta and World Resources Institute (2026), CHMv2, CC BY 4.0, imagery © 2016 Vantor",
    "Building heights: Google Open Buildings 2.5D Temporal, CC BY 4.0",
    "Contains modified Copernicus Sentinel data 2026",
  ],
  notes: [
    "ต้นไม้อยู่ตรงตำแหน่งและความสูงจริงจากภาพถ่ายดาวเทียมปี 2019 รูปทรงพุ่มเป็นแบบทั่วไป เพราะไม่มีข้อมูลชนิดต้นไม้",
    "อาคารใช้ผังจริง ความสูงเป็นค่าประมาณจากดาวเทียมปี 2023 อาจคลาดเคลื่อนหลายเมตร สีหลังคามาจากภาพดาวเทียม ผนังเป็นสีพื้น เพราะไม่มีข้อมูล",
    "สีดาวเทียมมาจาก Sentinel-2 ความละเอียด 10 ม. ถ่าย 21 พ.ย. 2026",
    "ศาลเจ้านาจาปั้นตามผังจริงจาก OpenStreetMap และรูปถ่ายด้านหน้า รายละเอียดที่ไม่มีในรูปทำเรียบไว้ แสงที่ศาลตอนก่อนเช้าใส่เพื่อให้มองเห็น ไม่ใช่ข้อมูลจริง",
    "ป้ายวงเวียนบางแสนปั้นตามรูปถ่ายราวกลางธันวาคม 2026 ขนาดกะจากรูป ไม่ได้ใส่กรวยและรั้วก่อสร้างที่เห็นในรูป",
    "ผาหินหัวเขาสามมุก ศาลเจ้าแม่สามมุก และลานแหลมแท่นปั้นตามรูปถ่าย ตำแหน่งเสาธงและสนามหญ้ามาจาก OpenStreetMap ส่วนความสูงของผา ขนาดศาล และจุดตั้งป้ายกะจากรูป",
    "ซุ้มปล่อยตัวและเส้นชัยปั้นตามรูปเช้าวันแข่ง ไม่ใส่โลโก้ผู้สนับสนุน วางให้ตรงกับพิกัด GPS นาฬิกาบนซุ้มเดินตามเวลาจริง พลุของจริงจุดตอนปล่อยตัวแต่ละรอบ (04:00, 04:15, 04:30) ในภาพจุดตอนคุณออกตัว",
    "The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.",
    "ไม่ได้จัดทำโดยผู้จัดงาน Bangsaen21 และไม่ได้เกี่ยวข้องกัน",
  ],
  cleared: [
    { origin: SHRINE.origin, buildings: SHRINE.covers },
    { origin: HEADLAND.origin, trees: HEADLAND.clear },
    { origin: CAPE.origin, trees: CAPE.clear },
  ],
  named: /หน่าจา|เทพมณเฑียรนาคดำ|^(วงเวียนบางแสน|แหลมแท่น|เขาสามมุก|ศาลเจ้าแม่สามมุก)$/,
  arch: ARCH,
  // Places runners know on this route. The sign is seen just past the circle, looking back at its face; the shrine from the sea side.
  spots: [
    { km: 1.225, from: [100.91591, 13.28401], text: "วงเวียนบางแสน", note: "ป้ายต้อนรับที่ใครมาก็ถ่ายรูป", toward: [100.9156841, 13.2837971], rig: { height: 3.4, back: 11, y: 0.8, turn: 1 }, slow: 0.93 },
    { km: 7.93, from: [100.92262, 13.32881], text: "ศาลเจ้านาจา", note: "วิหารจีนริมทะเลอ่างศิลา", toward: [100.923233, 13.328833], rig: { height: 26, back: 82, y: 0.76, turn: 0.95 }, slow: 0.85 },
    { km: 17.53, from: [100.90286, 13.31748], text: "หัวเขาสามมุก", note: "ผาหินกลางโค้ง กับศาลเจ้าแม่สามมุก", toward: [100.90285, 13.3172], rig: { height: 9, back: 42, y: 0.84, turn: 1 }, slow: 0.93 },
    { km: 19.71, from: [100.89801, 13.30221], text: "แหลมแท่น", note: "ลานธงอาเซียนริมทะเล", toward: [100.8976963, 13.302222], rig: { height: 3.6, back: 15, y: 0.8, turn: 1 }, slow: 0.93 },
  ],
  // In front of the runner, looking back at the arch they come through: the whole arch fits the picture.
  opening: { rig: { height: 4, back: 19, y: 0.76, turn: 1 }, aside: 2.5 },
  // High enough that the arch stays below the result card.
  finish: { rig: { height: 7.6, back: 21, y: 0.72, turn: 1 }, aside: 3 },
  build(kit, { archShift, startsAt }) {
    kit.stand(SHRINE.origin, buildShrine());
    kit.stand(ROUNDABOUT.origin, buildRoundabout(kit.around(ROUNDABOUT.origin)));
    kit.label(ROUNDABOUT.origin, buildLettering());
    for (const [{ origin }, model, pictures] of [[HEADLAND, buildHeadland, buildHeadlandName], [CAPE, buildCape, buildCapePictures]] as const) {
      kit.stand(origin, model(kit.around(origin)));
      kit.label(origin, pictures(kit.around(origin)));
    }
    const ground = kit.around(ARCH.origin);
    kit.stand(ARCH.origin, buildArch(ground, archShift));
    kit.label(ARCH.origin, buildArchWords(ground, archShift));
    const clocks = buildArchClocks(ground, archShift);
    kit.label(ARCH.origin, clocks);
    const fountains = buildArchFountains(ground, archShift, startsAt);
    kit.add(ARCH.origin, fountains.points);
    return {
      show(unixSeconds) {
        clocks.show(unixSeconds);
        fountains.show(unixSeconds);
      },
    };
  },
};

export default scene;

import type { RoomId } from './types';

/**
 * 新地图只需要在这里添加一个模板配置，再在 maps.ts 注册地图主题与房间描述。
 * 布局算法本身不需要增加新的 if/else 或修改生成逻辑。
 */
export type LayoutStyle = 'tall' | 'resort' | 'branching' | 'compact' | 'street';
export type LayoutGround = keyof typeof LAYOUT_TEMPLATES;

export interface LayoutRegion {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LayoutTemplate {
  style: LayoutStyle;
  dimensions: [number, number];
  footprint: LayoutRegion[];
  /** 固定地标房间：不参与 BSP 切分，保留精确位置与相邻关系。 */
  fixedRooms?: Array<{ room: RoomId; region: LayoutRegion }>;
  roomOrder: RoomId[];
  preferredLinks: Array<[RoomId, RoomId]>;
  extraDoorCount: number;
}

export const LAYOUT_TEMPLATES = {
  midwich: {
    style: 'tall', dimensions: [13, 18], extraDoorCount: 2,
    footprint: [
      { left: 3, top: 0, width: 7, height: 5 },
      { left: 0, top: 5, width: 5, height: 6 },
      { left: 5, top: 5, width: 6, height: 8 },
      { left: 11, top: 5, width: 2, height: 6 },
      { left: 0, top: 11, width: 5, height: 7 },
      { left: 7, top: 13, width: 6, height: 5 },
    ],
    roomOrder: ['attic','chapel','library','study','nursery','bedroom','guestroom','bathroom','foyer','hall','corridor','conservatory','dining','kitchen','workshop','storage','laundry','basement','wine','balcony','exit','garage','stairwell'],
    preferredLinks: [['hall','corridor'],['corridor','nursery'],['corridor','study'],['study','library'],['corridor','chapel'],['hall','foyer'],['dining','kitchen'],['dining','hall'],['stairwell','basement'],['basement','workshop'],['workshop','storage'],['laundry','storage']],
  },
  ormond: {
    style: 'resort', dimensions: [22, 14], extraDoorCount: 5,
    footprint: [
      { left: 6, top: 0, width: 10, height: 4 },
      { left: 2, top: 4, width: 9, height: 5 },
      { left: 11, top: 4, width: 9, height: 5 },
      { left: 0, top: 9, width: 7, height: 5 },
      { left: 8, top: 9, width: 8, height: 5 },
      { left: 16, top: 9, width: 6, height: 5 },
    ],
    roomOrder: ['attic','guestroom','bedroom','nursery','bathroom','balcony','conservatory','library','chapel','foyer','hall','dining','kitchen','corridor','workshop','storage','laundry','basement','wine','exit','stairwell','garage','study'],
    preferredLinks: [['hall','foyer'],['hall','dining'],['dining','kitchen'],['hall','corridor'],['corridor','bedroom'],['corridor','guestroom'],['bedroom','bathroom'],['hall','library'],['library','chapel'],['basement','workshop'],['workshop','storage'],['laundry','basement'],['conservatory','balcony']],
  },
  badham: {
    style: 'branching', dimensions: [17, 15], extraDoorCount: 3,
    footprint: [
      { left: 4, top: 0, width: 9, height: 4 },
      { left: 0, top: 4, width: 8, height: 6 },
      { left: 8, top: 4, width: 6, height: 7 },
      { left: 14, top: 4, width: 3, height: 5 },
      { left: 1, top: 10, width: 7, height: 5 },
      { left: 8, top: 11, width: 9, height: 4 },
    ],
    roomOrder: ['attic','nursery','guestroom','bedroom','bathroom','library','foyer','hall','corridor','dining','kitchen','conservatory','exit','workshop','storage','laundry','stairwell','basement','wine','study','chapel','balcony','garage'],
    preferredLinks: [['hall','foyer'],['hall','corridor'],['corridor','nursery'],['corridor','guestroom'],['corridor','bedroom'],['nursery','storage'],['dining','kitchen'],['kitchen','hall'],['stairwell','basement'],['basement','wine'],['laundry','storage'],['library','nursery']],
  },
  asylum: {
    style: 'compact', dimensions: [14, 13], extraDoorCount: 3,
    footprint: [
      { left: 3, top: 0, width: 8, height: 3 },
      { left: 0, top: 3, width: 6, height: 5 },
      { left: 6, top: 3, width: 6, height: 6 },
      { left: 12, top: 3, width: 2, height: 5 },
      { left: 1, top: 8, width: 5, height: 5 },
      { left: 6, top: 9, width: 8, height: 4 },
    ],
    roomOrder: ['attic','nursery','bedroom','guestroom','bathroom','study','library','foyer','hall','corridor','chapel','dining','kitchen','conservatory','exit','storage','laundry','workshop','stairwell','basement','wine','balcony','garage'],
    preferredLinks: [['hall','foyer'],['hall','corridor'],['corridor','bedroom'],['corridor','nursery'],['corridor','guestroom'],['corridor','study'],['study','library'],['library','wine'],['stairwell','basement'],['basement','workshop'],['laundry','storage'],['kitchen','dining'],['chapel','foyer']],
  },
  lampkin: {
    style: 'street', dimensions: [22, 16], extraDoorCount: 4,
    footprint: [
      { left: 0, top: 0, width: 22, height: 7 },
      { left: 0, top: 9, width: 22, height: 7 },
    ],
    fixedRooms: [
      { room: 'street_exit_west', region: { left: 0, top: 7, width: 3, height: 2 } },
      { room: 'street_west', region: { left: 3, top: 7, width: 5, height: 2 } },
      { room: 'street_center', region: { left: 8, top: 7, width: 6, height: 2 } },
      { room: 'street_east', region: { left: 14, top: 7, width: 5, height: 2 } },
      { room: 'street_exit_east', region: { left: 19, top: 7, width: 3, height: 2 } },
    ],
    roomOrder: ['attic','nursery','bedroom','guestroom','bathroom','balcony','foyer','hall','corridor','study','library','dining','kitchen','conservatory','exit','workshop','storage','laundry','stairwell','basement','wine','chapel','garage','street_exit_west','street_west','street_center','street_east','street_exit_east'],
    preferredLinks: [['street_exit_west','street_west'],['street_west','street_center'],['street_center','street_east'],['street_east','street_exit_east'],['hall','foyer'],['hall','corridor'],['corridor','bedroom'],['corridor','nursery'],['corridor','guestroom'],['bedroom','bathroom'],['kitchen','dining'],['dining','hall'],['stairwell','basement'],['basement','workshop'],['workshop','storage'],['laundry','basement'],['conservatory','balcony']],
  },
} satisfies Record<string, LayoutTemplate>;

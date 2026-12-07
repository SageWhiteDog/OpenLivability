import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bike,
  BookOpen,
  Building2,
  Car,
  CheckCircle2,
  Database,
  Flame,
  Hospital,
  Loader2,
  Navigation,
  Scale,
  ShoppingBag,
  ShoppingBasket,
  Star,
  TrainFront,
  Trees,
  X,
} from 'lucide-react';
import { CityLandmark, getLandmarksForCity } from '../data/cityLandmarks';
import {
  CompoundSpotlightAnalysis,
  CountyInfo,
  CustomSpotInspection,
  MetroStation,
  MultimodalRouteResult,
  PKEntry,
  ProvinceGoal,
  RealPoiItem,
  RentalCompound,
  RouteMode,
  SelectedMetroStationView,
  SpotlightPoiCategory,
} from '../types';
import { compoundObjectiveVerdict, inferCompoundHousingProfile } from '../utils/spatialEngine';

interface RightInspectorProps {
  county: CountyInfo | null;
  compound: RentalCompound | null;
  customSpot: CustomSpotInspection | null;
  selectedMetroStation: SelectedMetroStationView | null;
  spotlightAnalysis: CompoundSpotlightAnalysis | null;
  spotlightPoiCategory: SpotlightPoiCategory;
  spotlightRealPois: RealPoiItem[];
  realPoisLoading: boolean;
  selectedRealPoi: RealPoiItem | null;
  sampledHeights?: number[];
  multimodalRoute: MultimodalRouteResult | null;
  routeLoading: boolean;
  activeRouteMode: RouteMode;
  activeTransitPlanIdx: number;
  routeTarget: { name: string; lon: number; lat: number };
  commuteMin?: number;
  workAnchor: { name: string; lon: number; lat: number };
  provinceGoal: ProvinceGoal;
  inPK: boolean;
  isFavorite: boolean;
  favoriteIds: Set<string>;
  onClose: () => void;
  onEnterCountyCity: (co: CountyInfo) => void;
  onSelectCompound: (c: RentalCompound) => void;
  onSelectMetroStation: (st: MetroStation) => void;
  onChangeSpotlightPoiCategory: (cat: SpotlightPoiCategory) => void;
  onSelectRealPoi: (poi: RealPoiItem | null) => void;
  onSelectRouteTarget: (target: { name: string; lon: number; lat: number }) => void;
  onChangeRouteMode: (mode: RouteMode) => void;
  onChangeTransitPlanIdx: (idx: number) => void;
  onToggleFavorite: (compoundId: string) => void;
  onTogglePK: (entry: PKEntry) => void;
}

const BEIKE_CITY_SLUG: Record<string, string> = {
  '330100': 'hz',
  '330200': 'nb',
  '330300': 'wz',
  '330400': 'jx',
  '330500': 'huzhou',
  '330600': 'sx',
  '330700': 'jh',
  '330800': 'qz',
  '330900': 'zs',
  '331000': 'tz',
  '331100': 'lishui',
};

const CITY_NAME_BY_CODE: Record<string, string> = {
  '330100': '杭州市',
  '330200': '宁波市',
  '330300': '温州市',
  '330400': '嘉兴市',
  '330500': '湖州市',
  '330600': '绍兴市',
  '330700': '金华市',
  '330800': '衢州市',
  '330900': '舟山市',
  '331000': '台州市',
  '331100': '丽水市',
};

function getBeikeUrl(cityCode: string, keyword: string): string {
  const slug = BEIKE_CITY_SLUG[cityCode] || 'hz';
  return `https://${slug}.zu.ke.com/zufang/rs${encodeURIComponent(keyword)}/`;
}

function fmtDist(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`;
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  county,
  compound,
  customSpot,
  selectedMetroStation,
  spotlightAnalysis,
  spotlightPoiCategory,
  spotlightRealPois,
  realPoisLoading,
  selectedRealPoi,
  sampledHeights,
  multimodalRoute,
  routeLoading,
  activeRouteMode,
  activeTransitPlanIdx,
  routeTarget,
  commuteMin,
  workAnchor,
  provinceGoal,
  inPK,
  isFavorite,
  favoriteIds,
  onClose,
  onEnterCountyCity,
  onSelectCompound,
  onSelectMetroStation,
  onChangeSpotlightPoiCategory,
  onSelectRealPoi,
  onSelectRouteTarget,
  onChangeRouteMode,
  onChangeTransitPlanIdx,
  onToggleFavorite,
  onTogglePK,
}) => {
  if (!county && !compound && !customSpot && !selectedMetroStation) return null;

  // MODE 0: METRO STATION 800m RING HUNTING CARD
  if (!compound && !customSpot && selectedMetroStation) {
    const { station, cityCode, nearbyCompounds800m, nearbyCompounds1500m } = selectedMetroStation;
    const cityLabel = CITY_NAME_BY_CODE[cityCode] || '浙江省';
    return (
      <aside className="fixed right-[18px] top-[18px] bottom-[18px] w-[356px] max-w-[calc(100vw-36px)] z-25 rounded-[22px] apple-glass flex flex-col overflow-hidden">
        <div className="px-5 pt-4 pb-3.5 border-b border-black/5 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E5484D]/12 text-[#B91C1C]">
              🚇 沿地铁选房 · 800m 步行黄金圈
            </span>
            <button
              type="button"
              aria-label="关闭站点面板"
              onClick={onClose}
              className="p-1 rounded-full hover:bg-black/5 text-[#6E6E73]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <h2 className="text-[20px] font-bold tracking-tight text-[#1D1D1F] mt-2">
            {cityLabel.replace('市', '')} · {station.name}站
          </h2>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {station.lines.map((ln) => (
              <span
                key={ln}
                className="px-2 py-0.5 rounded-full bg-[#007AFF]/12 text-[#0062CC] text-[11px] font-bold"
              >
                地铁 {ln}
              </span>
            ))}
          </div>
          <p className="text-[11.5px] text-[#6E6E73] mt-1.5">
            点击下方小区可立即开启聚光灯；800m 圈内 {nearbyCompounds800m.length} 个 · 1.5km 圈内 {nearbyCompounds1500m.length} 个
          </p>
        </div>

        <div className="flex-1 overflow-y-auto apple-scroll px-5 py-3.5 space-y-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#B91C1C] mb-2">
              步行 ≤10 分钟（800m 内可租小区）
            </div>
            {nearbyCompounds800m.length === 0 ? (
              <div className="p-3 rounded-xl bg-white/70 text-xs text-[#6E6E73]">
                800m 内暂无入库小区，请看下方 1.5km 骑行接驳圈候选。
              </div>
            ) : (
              <div className="space-y-2">
                {nearbyCompounds800m.map((cp) => {
                  const prof = inferCompoundHousingProfile(cp);
                  const fav = favoriteIds.has(cp.id);
                  return (
                    <div
                      key={cp.id}
                      onClick={() => onSelectCompound(cp)}
                      className="p-2.5 rounded-2xl bg-white/85 hover:bg-white border border-black/5 cursor-pointer transition-all"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[13px] text-[#1D1D1F] truncate">{cp.name}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-xs font-bold text-[#007AFF]">¥{cp.estRent.toLocaleString()}/月</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(cp.id);
                            }}
                            className="p-1 rounded-full hover:bg-[#F59E0B]/15"
                          >
                            <Star className={`w-3.5 h-3.5 ${fav ? 'fill-[#F59E0B] text-[#F59E0B]' : 'text-[#A1A1AA]'}`} />
                          </button>
                        </div>
                      </div>
                      <div className="text-[10.5px] text-[#515154] mt-1 flex items-center justify-between">
                        <span>{prof.elevatorBadge} · 餐饮{cp.diningCount18} · {cp.nearestMallName.slice(0, 6)}</span>
                        <span className="font-bold text-[#B91C1C]">步行 {cp.walkM}m ({cp.walkMin}分)</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {nearbyCompounds1500m.length > 0 && (
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wide text-[#0062CC] mb-2">
                单车 5 分钟可达（800m~1.5km 圈）
              </div>
              <div className="space-y-2">
                {nearbyCompounds1500m.slice(0, 8).map((cp) => {
                  const prof = inferCompoundHousingProfile(cp);
                  return (
                    <div
                      key={cp.id}
                      onClick={() => onSelectCompound(cp)}
                      className="p-2.5 rounded-2xl bg-white/75 hover:bg-white border border-black/5 cursor-pointer transition-all"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[12.5px] text-[#1D1D1F] truncate">{cp.name}</span>
                        <span className="text-xs font-bold text-[#007AFF]">¥{cp.estRent.toLocaleString()}/月</span>
                      </div>
                      <div className="text-[10.5px] text-[#6E6E73] mt-0.5 flex items-center justify-between">
                        <span>{prof.elevatorBadge} · 噪声 {cp.noiseDb}dB</span>
                        <span>{cp.walkM}m</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // MODE 1: REAL COMPOUND 3D SPOTLIGHT INSPECTOR
  if (compound) {
    const verdict = compoundObjectiveVerdict(compound, commuteMin);
    const housingProfile = inferCompoundHousingProfile(compound, sampledHeights);
    const cityLabel = CITY_NAME_BY_CODE[compound.cityCode] || '浙江省';
    const cityLandmarks = getLandmarksForCity(compound.cityCode);
    const beikeUrl = compound.detailUrl || getBeikeUrl(compound.cityCode, compound.name);
    const amapUrl = `https://ditu.amap.com/search?query=${encodeURIComponent(cityLabel + ' ' + compound.name)}`;
    const rKm = spotlightAnalysis?.effectiveRadiusKm ?? 1.8;

    return (
      <aside className="fixed right-[18px] top-[18px] bottom-[18px] w-[360px] max-w-[calc(100vw-36px)] z-25 rounded-[22px] apple-glass flex flex-col overflow-hidden">
        <div className="px-5 pt-4 pb-3 border-b border-black/5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FF9500]/14 text-[#B86500]">
              {cityLabel.replace('市', '')} · {rKm}km 聚光灯体检
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onToggleFavorite(compound.id)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                  isFavorite
                    ? 'bg-[#F59E0B] text-white border-[#F59E0B]'
                    : 'bg-white text-[#3A3A3C] border-black/10 hover:bg-[#FFFBEB]'
                }`}
              >
                <Star className={`w-3 h-3 ${isFavorite ? 'fill-white text-white' : 'text-[#F59E0B]'}`} />
                {isFavorite ? '已收藏' : '收藏'}
              </button>
              <button
                type="button"
                aria-label="关闭体检卡"
                onClick={onClose}
                className="p-1 rounded-full hover:bg-black/5 text-[#6E6E73]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 mt-2">
            <div className="min-w-0">
              <h2 className="text-[19px] font-bold tracking-tight text-[#1D1D1F] leading-snug">
                {compound.name}
              </h2>
              <p className="text-xs text-[#6E6E73] mt-0.5 truncate">
                {compound.county} · {compound.plate.split('·').pop()?.trim()}
              </p>
            </div>
            <div
              className="w-13 h-13 rounded-full flex items-center justify-center shrink-0 p-1"
              style={{
                background: `conic-gradient(#34C759 0% ${verdict.score}%, rgba(120,120,128,0.16) ${verdict.score}% 100%)`,
              }}
            >
              <div className="w-11 h-11 rounded-full bg-white flex flex-col items-center justify-center leading-none">
                <strong className="text-[16px] font-extrabold text-[#1D1D1F]">{verdict.score}</strong>
                <span className="text-[9px] font-bold text-[#248A3D] mt-0.5">便利度</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto apple-scroll px-5 py-3.5 space-y-3.5">
          {/* 3-tier rent benchmark + transparent provenance */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10.5px] font-bold text-[#6E6E73]">
                月租参考区间
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  compound.rentSource === 'beike-snapshot' || compound.rentBadge === '实测样本校准'
                    ? 'bg-[#34C759]/15 text-[#1E7E34]'
                    : 'bg-[#007AFF]/10 text-[#0062CC]'
                }`}
              >
                {compound.rentBadge === '实测样本校准' || compound.rentSource === 'beike-snapshot'
                  ? '实测样本校准'
                  : '地段·电梯·地铁多维估算'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div className="bg-white/85 border border-black/5 rounded-xl p-2 text-center">
                <div className="text-[10px] font-semibold text-[#6E6E73]">合租单间参考</div>
                <div className="text-[13.5px] font-bold text-[#1D1D1F] mt-0.5 tabular-nums">
                  ¥{compound.rentShared.toLocaleString()}
                </div>
              </div>
              <div className="bg-[#007AFF]/8 border border-[#007AFF]/20 rounded-xl p-2 text-center">
                <div className="text-[10px] font-semibold text-[#0062CC]">整租一居主流</div>
                <div className="text-[13.5px] font-bold text-[#007AFF] mt-0.5 tabular-nums">
                  ¥{compound.estRent.toLocaleString()}
                </div>
              </div>
              <div className="bg-white/85 border border-black/5 rounded-xl p-2 text-center">
                <div className="text-[10px] font-semibold text-[#6E6E73]">整租两居参考</div>
                <div className="text-[13.5px] font-bold text-[#1D1D1F] mt-0.5 tabular-nums">
                  ¥{compound.rent2b.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* Module 2: Compound Housing Profile (Elevator vs Walk-up, Era, Takeout) */}
          <div className="bg-white/90 border border-black/5 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-[#1D1D1F]">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#FF9500]" />
                房屋楼栋与夜宵外卖画像
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  housingProfile.hasElevatorLikely
                    ? 'bg-[#007AFF]/12 text-[#0062CC]'
                    : 'bg-[#FF9500]/14 text-[#B45309]'
                }`}
              >
                {housingProfile.elevatorBadge} · {housingProfile.elevatorType}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="bg-[#F5F5F7] rounded-xl px-2.5 py-1.5">
                <div className="text-[#6E6E73] text-[10px]">楼高/层数估计</div>
                <div className="font-bold text-[#1D1D1F] mt-0.5 truncate">{housingProfile.floorsLabel}</div>
              </div>
              <div className="bg-[#F5F5F7] rounded-xl px-2.5 py-1.5">
                <div className="text-[#6E6E73] text-[10px]">年代与社区气质</div>
                <div className="font-bold text-[#1D1D1F] mt-0.5 truncate">{housingProfile.eraLabel}</div>
              </div>
              <div className="bg-[#F5F5F7] rounded-xl px-2.5 py-1.5">
                <div className="text-[#6E6E73] text-[10px]">外卖夜宵方便度</div>
                <div className="font-bold text-[#C2410C] mt-0.5 truncate">{housingProfile.takeoutLabel}</div>
              </div>
              <div className="bg-[#F5F5F7] rounded-xl px-2.5 py-1.5">
                <div className="text-[#6E6E73] text-[10px]">监测声环境 / 二手均价</div>
                <div className="font-bold text-[#248A3D] mt-0.5 tabular-nums">
                  {compound.noiseDb}dB · {(compound.priceSqm / 10000).toFixed(1)}万
                </div>
              </div>
            </div>
            <div className="text-[10px] text-[#6E6E73]">
              推断依据：{housingProfile.provenance}
            </div>
          </div>

          {/* Module 4 & 5: City Landmark Reachability & Amap Multimodal Route Planner */}
          <div className="bg-white/90 border border-[#007AFF]/20 rounded-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-[#0062CC]">
                <Navigation className="w-3.5 h-3.5" />
                实景通勤 & 地标可达性规划
              </span>
              <span className="text-[10px] font-semibold text-[#6E6E73]">
                {routeLoading
                  ? '规划路线中…'
                  : multimodalRoute?.source === 'amap-live'
                  ? '高德实时路网'
                  : '轨交路网估算'}
              </span>
            </div>

            {/* Quick destination anchor chips (Work Hub + Landmarks like West Lake!) */}
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => onSelectRouteTarget(workAnchor)}
                className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                  routeTarget.name === workAnchor.name
                    ? 'bg-[#007AFF] text-white border-[#007AFF]'
                    : 'bg-[#F2F2F7] text-[#3A3A3C] border-black/5 hover:bg-white'
                }`}
              >
                💼 {workAnchor.name.slice(0, 7)}
              </button>
              {cityLandmarks.slice(0, 4).map((lm: CityLandmark) => {
                const active = routeTarget.name === lm.name;
                return (
                  <button
                    key={lm.id}
                    type="button"
                    onClick={() => onSelectRouteTarget({ name: lm.name, lon: lm.lon, lat: lm.lat })}
                    className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                      active
                        ? 'bg-[#248A3D] text-white border-[#248A3D]'
                        : 'bg-white text-[#1D1D1F] border-black/8 hover:bg-[#F0FDF4]'
                    }`}
                  >
                    {lm.badge} {lm.shortName}
                  </button>
                );
              })}
            </div>

            {/* 3-Mode Comparison Cards */}
            {multimodalRoute ? (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangeRouteMode('transit')}
                    className={`p-2 rounded-xl border text-left transition-all ${
                      activeRouteMode === 'transit'
                        ? 'bg-[#007AFF]/10 border-[#007AFF] shadow-sm'
                        : 'bg-[#F8FAFC] border-black/5 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-[10px] font-bold text-[#0062CC]">
                      <TrainFront className="w-3 h-3" />
                      公交地铁
                    </div>
                    <div className="text-[14px] font-extrabold text-[#1D1D1F] mt-0.5 tabular-nums">
                      {multimodalRoute.transit.plans[activeTransitPlanIdx]?.timeMin ?? '--'} 分
                    </div>
                    <div className="text-[9.5px] text-[#6E6E73] truncate">
                      步行{multimodalRoute.transit.plans[activeTransitPlanIdx]?.walkM ?? 0}m
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChangeRouteMode('riding')}
                    className={`p-2 rounded-xl border text-left transition-all ${
                      activeRouteMode === 'riding'
                        ? 'bg-[#34C759]/12 border-[#248A3D] shadow-sm'
                        : 'bg-[#F8FAFC] border-black/5 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-[10px] font-bold text-[#1E7E34]">
                      <Bike className="w-3 h-3" />
                      电瓶车骑行
                    </div>
                    <div className="text-[14px] font-extrabold text-[#1D1D1F] mt-0.5 tabular-nums">
                      {multimodalRoute.riding.timeMin} 分
                    </div>
                    <div className="text-[9.5px] text-[#6E6E73]">
                      {multimodalRoute.riding.distanceKm} km
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChangeRouteMode('driving')}
                    className={`p-2 rounded-xl border text-left transition-all ${
                      activeRouteMode === 'driving'
                        ? 'bg-[#FF9500]/14 border-[#D97706] shadow-sm'
                        : 'bg-[#F8FAFC] border-black/5 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-[10px] font-bold text-[#B45309]">
                      <Car className="w-3 h-3" />
                      驾车打车
                    </div>
                    <div className="text-[14px] font-extrabold text-[#1D1D1F] mt-0.5 tabular-nums">
                      {multimodalRoute.driving.timeMin} 分
                    </div>
                    <div className="text-[9.5px] text-[#6E6E73]">
                      {multimodalRoute.driving.taxiYuan
                        ? `约¥${multimodalRoute.driving.taxiYuan}`
                        : `${multimodalRoute.driving.distanceKm} km`}
                    </div>
                  </button>
                </div>

                {/* Transit Plan Selector & Step Breakdown */}
                {activeRouteMode === 'transit' && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex gap-1">
                      {multimodalRoute.transit.plans.map((pl, idx) => (
                        <button
                          key={pl.label + idx}
                          type="button"
                          onClick={() => onChangeTransitPlanIdx(idx)}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            activeTransitPlanIdx === idx
                              ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                              : 'bg-white text-[#515154] border-black/10'
                          }`}
                        >
                          {pl.label} ({pl.timeMin}分{pl.costYuan ? `·¥${pl.costYuan}` : ''})
                        </button>
                      ))}
                    </div>
                    {multimodalRoute.transit.plans[activeTransitPlanIdx] && (
                      <div className="text-[11px] bg-[#F5F7FA] rounded-xl px-2.5 py-2 text-[#2C2C2E] leading-relaxed">
                        {multimodalRoute.transit.plans[activeTransitPlanIdx].segments.join(' → ')}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#6E6E73] py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#007AFF]" />
                <span>正在计算实时路线…</span>
              </div>
            )}
          </div>

          {/* Module 3: 2km Spotlight Real Stores Interactive Explorer */}
          <div className="bg-white/85 border border-black/5 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-[#6E6E73]">
              <span className="flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-[#FF6B35]" />
                周边 2km 真实店铺点名（{spotlightAnalysis?.diningLevel || '日常配套'}）
              </span>
              <span className="text-[#C2410C]">约 {spotlightAnalysis?.diningTotalCount ?? compound.diningCount18} 处</span>
            </div>

            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'overview', label: '概览' },
                  { id: 'dining_all', label: '🍽️餐饮店' },
                  { id: 'takeout_night', label: '🌙夜宵外卖' },
                  { id: 'coffee_tea', label: '☕咖啡茶饮' },
                  { id: 'malls_supermarket', label: '🛍️商场超市' },
                ] as { id: SpotlightPoiCategory; label: string }[]
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onChangeSpotlightPoiCategory(cat.id)}
                  className={`px-2 py-1 rounded-full text-[10px] font-bold border transition-all ${
                    spotlightPoiCategory === cat.id
                      ? 'bg-[#FF6B35] text-white border-[#FF6B35]'
                      : 'bg-[#F5F5F7] text-[#3A3A3C] border-black/5 hover:bg-white'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {spotlightPoiCategory !== 'overview' ? (
              realPoisLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs text-[#6E6E73]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF6B35]" />
                  <span>正从高德实景抓取 2km 真实店名…</span>
                </div>
              ) : spotlightRealPois.length > 0 ? (
                <div className="space-y-1 max-h-48 overflow-y-auto apple-scroll pr-1">
                  {spotlightRealPois.slice(0, 12).map((poi) => {
                    const isSel = selectedRealPoi?.id === poi.id;
                    return (
                      <button
                        key={poi.id}
                        type="button"
                        onClick={() => onSelectRealPoi(poi)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-left text-xs border transition-all ${
                          isSel
                            ? 'bg-[#FF6B35]/12 border-[#FF6B35]'
                            : 'bg-[#F8FAFC] hover:bg-white border-black/5'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-bold text-[#1D1D1F] truncate">{poi.name}</div>
                          <div className="text-[10px] text-[#6E6E73] truncate">
                            {poi.typeLabel} · {poi.address}
                          </div>
                        </div>
                        <span className="text-[10.5px] font-bold text-[#FF6B35] shrink-0 tabular-nums">
                          {poi.distanceM}m
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-[#6E6E73] py-1">当前 2km 内未返回该品类细项点位，可切换其他品类查看。</div>
              )
            ) : (
              <div className="space-y-1.5 text-xs">
                {(spotlightAnalysis?.nearbyMalls || []).slice(0, 3).map((m) => (
                  <div
                    key={`${m.name}_${m.km}`}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-[#AF52DE]/6 border border-[#AF52DE]/20"
                  >
                    <span className="font-semibold flex items-center gap-1.5 truncate">
                      <ShoppingBag className="w-3.5 h-3.5 text-[#AF52DE] shrink-0" />
                      <span className="truncate">{m.name}</span>
                    </span>
                    <span className="font-bold text-[#6B21A8] shrink-0 ml-2 tabular-nums">{fmtDist(m.km)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Clickable Nearby Metro Stations & Transit */}
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#6E6E73] mb-1.5">
              {spotlightAnalysis && spotlightAnalysis.nearbyMetros.length > 0
                ? `附近地铁站（点击站名可查该站 800m 全部房源）`
                : '轨交与铁路接驳'}
            </div>
            <div className="space-y-1.5 text-xs">
              {spotlightAnalysis && spotlightAnalysis.nearbyMetros.length > 0 ? (
                spotlightAnalysis.nearbyMetros.slice(0, 3).map((st) => (
                  <button
                    key={st.name}
                    type="button"
                    onClick={() => onSelectMetroStation(st)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/85 hover:bg-white border border-black/5 text-left transition-all"
                  >
                    <span className="font-semibold flex items-center gap-2 truncate">
                      <TrainFront className="w-3.5 h-3.5 text-[#E5484D] shrink-0" />
                      <span className="truncate">
                        {st.name}站（{st.lines.slice(0, 3).join('/')}）
                      </span>
                    </span>
                    <span className="font-bold text-[#0062CC] shrink-0 ml-2 tabular-nums">
                      {fmtDist(st.km)} · 看站口房→
                    </span>
                  </button>
                ))
              ) : (
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/85 border border-black/5">
                  <span className="font-semibold flex items-center gap-2 truncate">
                    <TrainFront className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                    <span className="truncate">
                      {compound.metroName}（{compound.metroLines.join('/')}）
                    </span>
                  </span>
                  <span className="font-bold text-[#0062CC] shrink-0 ml-2 tabular-nums">
                    {fmtDist(compound.metroKm)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Parks, Hospitals, Wet Market, Libraries */}
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-[#6E6E73] mb-1.5">
              公园 · 医疗 · 买菜 · 阅读配套
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <Trees className="w-3.5 h-3.5 text-[#248A3D] shrink-0" />
                  <span className="truncate">{spotlightAnalysis?.nearbyParks[0]?.name || compound.parkName}</span>
                </span>
                <span className="font-bold text-[#248A3D] shrink-0 ml-2 tabular-nums">
                  {fmtDist(spotlightAnalysis?.nearbyParks[0]?.km ?? compound.parkKm)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <Hospital className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                  <span className="truncate">{spotlightAnalysis?.nearestHosp?.name || compound.hospName}</span>
                </span>
                <span className="font-bold text-[#0062CC] shrink-0 ml-2 tabular-nums">
                  {fmtDist(spotlightAnalysis?.nearestHosp?.km ?? compound.hospKm)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <ShoppingBasket className="w-3.5 h-3.5 text-[#30B0C7] shrink-0" />
                  <span className="truncate">{spotlightAnalysis?.nearestMarket?.name || compound.marketName}</span>
                </span>
                <span className="font-bold text-[#0062CC] shrink-0 ml-2 tabular-nums">
                  {fmtDist(spotlightAnalysis?.nearestMarket?.km ?? compound.marketKm)}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <BookOpen className="w-3.5 h-3.5 text-[#5856D6] shrink-0" />
                  <span className="truncate">{spotlightAnalysis?.nearestLib?.name || compound.libName}</span>
                </span>
                <span className="font-bold text-[#0062CC] shrink-0 ml-2 tabular-nums">
                  {fmtDist(spotlightAnalysis?.nearestLib?.km ?? compound.libKm)}
                </span>
              </div>
            </div>
          </div>

          {/* Objective Pros/Cons */}
          <div className="bg-white/85 border border-black/5 rounded-2xl p-3 space-y-2 text-[11.5px] leading-relaxed">
            {verdict.pros.map((p) => (
              <div key={p} className="flex items-start gap-2 text-[#1D1D1F]">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#248A3D] shrink-0 mt-0.5" />
                <span>{p}</span>
              </div>
            ))}
            {verdict.cons.map((c) => (
              <div key={c} className="flex items-start gap-2 text-[#515154]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                <span>{c}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-[10.5px] text-[#6E6E73] px-1">
            <Database className="w-3 h-3 text-[#34C759] shrink-0" />
            <span>依据：城市声环境监测 · 公租房/未来社区 · 40套政务数据集 · 高德实景API</span>
          </div>

          <button
            type="button"
            onClick={() =>
              onTogglePK({
                id: compound.id,
                kind: 'compound',
                title: compound.name,
                subtitle: `${compound.county} · ¥${compound.estRent}/月`,
                compound,
                commuteMin,
              })
            }
            className={`w-full py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border ${
              inPK
                ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                : 'bg-white text-[#1D1D1F] border-black/10 hover:bg-[#F2F2F7]'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            {inPK ? '已加入横向对比' : '加入横向对比（PK）'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 px-4 py-3 border-t border-black/5 bg-white/60 shrink-0">
          <a
            href={amapUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 py-2 rounded-xl bg-white border border-black/10 text-xs font-bold text-[#1D1D1F] hover:bg-[#F2F2F7]"
          >
            高德实景导航 <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
          <a
            href={beikeUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 py-2 rounded-xl bg-[#007AFF] text-xs font-bold text-white hover:bg-[#0066D6]"
          >
            贝壳在租房源 <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </aside>
    );
  }

  // MODE 2: CUSTOM STREET SPOTLIGHT INSPECTION
  if (customSpot) {
    const co = customSpot.county;
    const beikeUrl = getBeikeUrl(customSpot.city.code, co ? co.name : customSpot.city.shortName);
    const amapUrl = `https://ditu.amap.com/search?query=${encodeURIComponent(customSpot.subtitle)}`;

    return (
      <aside className="fixed right-[18px] top-[18px] bottom-[18px] w-[356px] max-w-[calc(100vw-36px)] z-25 rounded-[22px] apple-glass flex flex-col overflow-hidden">
        <div className="px-5 pt-4 pb-3.5 border-b border-black/5 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#007AFF]/12 text-[#0062CC]">
              任意街区 {spotlightAnalysis?.effectiveRadiusKm ?? 1.8}km 聚光灯
            </span>
            <button type="button" onClick={onClose} className="p-1 rounded-full hover:bg-black/5 text-[#6E6E73]">
              <X className="w-4 h-4" />
            </button>
          </div>
          <h2 className="text-[19px] font-bold tracking-tight text-[#1D1D1F] mt-2">{customSpot.title}</h2>
          <p className="text-xs text-[#6E6E73] mt-0.5">
            {customSpot.subtitle} · 坐标 {customSpot.lon.toFixed(4)}, {customSpot.lat.toFixed(4)}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto apple-scroll px-5 py-3.5 space-y-3.5">
          {co && (
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
                <div className="text-[10.5px] font-semibold text-[#6E6E73]">区县月均生活参考</div>
                <div className="text-[15px] font-bold text-[#007AFF] mt-0.5">
                  约 ¥{co.metrics.estMonthlyLivingCost.toLocaleString()}/月
                </div>
              </div>
              <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
                <div className="text-[10.5px] font-semibold text-[#6E6E73]">区域监测噪声</div>
                <div className="text-[15px] font-bold text-[#248A3D] mt-0.5">{co.metrics.noiseDb} dB</div>
              </div>
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            {spotlightAnalysis && (
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#FF6B35]/8 border border-[#FF6B35]/20">
                <span className="font-semibold flex items-center gap-2 text-[#9A3412]">
                  <Flame className="w-3.5 h-3.5 text-[#FF6B35] shrink-0" />
                  <span>圈内餐饮密度：{spotlightAnalysis.diningLevel}</span>
                </span>
                <span className="font-bold text-[#C2410C]">{spotlightAnalysis.diningTotalCount} 处</span>
              </div>
            )}
            {spotlightAnalysis?.nearbyMalls.slice(0, 2).map((m) => (
              <div
                key={m.name}
                className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/85 border border-[#AF52DE]/20"
              >
                <span className="font-semibold flex items-center gap-2 truncate">
                  <ShoppingBag className="w-3.5 h-3.5 text-[#AF52DE] shrink-0" />
                  <span className="truncate">{m.name}</span>
                </span>
                <span className="font-bold text-[#6B21A8] ml-2">{fmtDist(m.km)}</span>
              </div>
            ))}
            {(spotlightAnalysis?.nearbyMetros || []).slice(0, 2).map((st) => (
              <button
                key={st.name}
                type="button"
                onClick={() => onSelectMetroStation(st)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/80 hover:bg-white border border-black/5 text-left"
              >
                <span className="font-semibold flex items-center gap-2 truncate">
                  <TrainFront className="w-3.5 h-3.5 text-[#E5484D] shrink-0" />
                  <span className="truncate">
                    {st.name}站（{st.lines.slice(0, 2).join('/')}）
                  </span>
                </span>
                <span className="font-bold text-[#0062CC] ml-2">{fmtDist(st.km)} →</span>
              </button>
            ))}
            {customSpot.nearestHosp && (
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <Hospital className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                  <span className="truncate">{customSpot.nearestHosp.name}</span>
                </span>
                <span className="font-bold text-[#0062CC] ml-2">{fmtDist(customSpot.nearestHosp.km)}</span>
              </div>
            )}
            {customSpot.nearestPark && (
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/80 border border-black/5">
                <span className="font-semibold flex items-center gap-2 truncate">
                  <Trees className="w-3.5 h-3.5 text-[#248A3D] shrink-0" />
                  <span className="truncate">{customSpot.nearestPark.name}</span>
                </span>
                <span className="font-bold text-[#248A3D] ml-2">{fmtDist(customSpot.nearestPark.km)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 px-4 py-3 border-t border-black/5 bg-white/60 shrink-0">
          <a
            href={amapUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 py-2 rounded-xl bg-white border border-black/10 text-xs font-bold text-[#1D1D1F]"
          >
            高德实景 <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
          <a
            href={beikeUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1 py-2 rounded-xl bg-[#007AFF] text-xs font-bold text-white"
          >
            贝壳附近租房 <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </aside>
    );
  }

  // MODE 3: COUNTY INSPECTION CARD
  if (!county) return null;
  const activeScore = Math.round(county.scores[provinceGoal] ?? county.scores.sojourn);
  const beikeUrl = getBeikeUrl(county.cityCode, county.name);
  const amapUrl = `https://ditu.amap.com/search?query=${encodeURIComponent(county.cityName + county.name)}`;

  return (
    <aside className="fixed right-[18px] top-[18px] bottom-[18px] w-[356px] max-w-[calc(100vw-36px)] z-25 rounded-[22px] apple-glass flex flex-col overflow-hidden">
      <div className="px-5 pt-4 pb-3.5 border-b border-black/5 shrink-0">
        <div className="flex items-start justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#34C759]/15 text-[#1E7E34]">
            区县客观生活档案
          </span>
          <button
            type="button"
            aria-label="关闭区县详情"
            onClick={onClose}
            className="p-1 rounded-full hover:bg-black/5 text-[#6E6E73]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 mt-2">
          <div className="min-w-0">
            <h2 className="text-[20px] font-bold tracking-tight text-[#1D1D1F] leading-snug">
              {county.cityName.replace('市', '')} · {county.name}
            </h2>
            <p className="text-xs text-[#6E6E73] mt-0.5">{county.verdict.headline}</p>
          </div>
          <div
            className="w-14 h-14 rounded-full flex items-center justify-center shrink-0"
            style={{
              background: `conic-gradient(#34C759 0% ${activeScore}%, rgba(120,120,128,0.16) ${activeScore}% 100%)`,
            }}
          >
            <div className="w-11 h-11 rounded-full bg-white flex flex-col items-center justify-center leading-none">
              <strong className="text-[17px] font-extrabold text-[#1D1D1F]">{activeScore}</strong>
              <span className="text-[9px] font-bold text-[#248A3D] mt-0.5">匹配分</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto apple-scroll px-5 py-3.5 space-y-3.5">
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
            <div className="text-[10.5px] font-semibold text-[#6E6E73]">高铁至杭州 / 上海</div>
            <div className="text-[14px] font-bold text-[#007AFF] mt-0.5 tabular-nums">
              {county.hsr.toHangzhouMin}m / {county.hsr.toShanghaiMin}m
            </div>
          </div>
          <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
            <div className="text-[10.5px] font-semibold text-[#6E6E73]">环境监测噪声</div>
            <div className="text-[14px] font-bold text-[#248A3D] mt-0.5 tabular-nums">
              {county.metrics.noiseDb} dB
            </div>
          </div>
          <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
            <div className="text-[10.5px] font-semibold text-[#6E6E73]">人均可支配与结余</div>
            <div className="text-[14px] font-bold text-[#1D1D1F] mt-0.5 tabular-nums">
              ¥{(county.metrics.urbanIncome / 10000).toFixed(1)}万 · {county.metrics.savingsRate}%
            </div>
          </div>
          <div className="bg-white/85 border border-black/5 rounded-xl p-2.5">
            <div className="text-[10.5px] font-semibold text-[#6E6E73]">参考月均生活成本</div>
            <div className="text-[14px] font-bold text-[#1D1D1F] mt-0.5 tabular-nums">
              约 ¥{county.metrics.estMonthlyLivingCost.toLocaleString()}/月
            </div>
          </div>
        </div>

        <div>
          <div className="text-[11px] font-bold uppercase tracking-wide text-[#6E6E73] mb-1.5">
            政务公开配套家底
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center text-xs">
            <div className="bg-white/80 border border-black/5 rounded-xl py-2 px-1">
              <div className="font-bold text-[#1D1D1F]">{county.metrics.grade3Hospitals} 家</div>
              <div className="text-[10px] text-[#6E6E73]">三级医院</div>
            </div>
            <div className="bg-white/80 border border-black/5 rounded-xl py-2 px-1">
              <div className="font-bold text-[#1D1D1F]">{county.metrics.forestParks} 处</div>
              <div className="text-[10px] text-[#6E6E73]">森林公园</div>
            </div>
            <div className="bg-white/80 border border-black/5 rounded-xl py-2 px-1">
              <div className="font-bold text-[#1D1D1F]">{county.metrics.trustedMerchants} 家</div>
              <div className="text-[10px] text-[#6E6E73]">放心消费店</div>
            </div>
          </div>
        </div>

        {county.highlights.forestParkNames.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {county.highlights.forestParkNames.slice(0, 4).map((fp) => (
              <span
                key={fp}
                className="px-2 py-0.5 rounded-full bg-[#34C759]/12 text-[#1B7A34] text-[10.5px] font-semibold"
              >
                🌳 {fp}
              </span>
            ))}
          </div>
        )}

        <div className="bg-white/85 border border-black/5 rounded-2xl p-3 space-y-2 text-[11.8px] leading-relaxed">
          {county.verdict.pros.map((p) => (
            <div key={p} className="flex items-start gap-2 text-[#1D1D1F]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#248A3D] shrink-0 mt-0.5" />
              <span>{p}</span>
            </div>
          ))}
          {county.verdict.cons.map((c) => (
            <div key={c} className="flex items-start gap-2 text-[#515154]">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
              <span>{c}</span>
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onEnterCountyCity(county)}
            className="flex-1 py-2.5 rounded-xl bg-[#007AFF] text-white text-xs font-bold hover:bg-[#0066D6] shadow-sm"
          >
            进入 {county.name} 选房 →
          </button>
          <button
            type="button"
            onClick={() =>
              onTogglePK({
                id: county.adcode,
                kind: 'county',
                title: `${county.cityName.replace('市', '')} · ${county.name}`,
                subtitle: `高铁${county.hsr.toHangzhouMin}m · ${county.metrics.noiseDb}dB`,
                county,
              })
            }
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1 border ${
              inPK ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]' : 'bg-white text-[#1D1D1F] border-black/10'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            {inPK ? '已加对比' : '对比'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 px-4 py-3 border-t border-black/5 bg-white/60 shrink-0">
        <a
          href={amapUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center gap-1 py-2 rounded-xl bg-white border border-black/10 text-xs font-bold text-[#1D1D1F]"
        >
          高德地图 <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
        <a
          href={beikeUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center gap-1 py-2 rounded-xl bg-[#007AFF] text-xs font-bold text-white"
        >
          贝壳当地租房 <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
      </div>
    </aside>
  );
};

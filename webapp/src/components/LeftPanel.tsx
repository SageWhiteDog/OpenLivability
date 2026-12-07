import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Filter,
  Flame,
  KeyRound,
  Layers,
  Loader2,
  MapPin,
  RotateCcw,
  Scale,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import { getLandmarksForCity } from '../data/cityLandmarks';
import {
  AdvisorMessage,
  AdvisorRecommendation,
  CityAtmosphereLens,
  CityFilters,
  CityInfo,
  CitySortMode,
  CountyInfo,
  HsrOrigin,
  PKEntry,
  ProvinceFilters,
  ProvinceGoal,
  RentalCompound,
  ShortlistFunnelFilters,
  UserApiConfig,
  ViewScale,
  WorkHub,
} from '../types';
import { searchWorkDestinations } from '../utils/amapClient';
import {
  CommuteComputation,
  inferCompoundHousingProfile,
  matchProvinceCounty,
  scoreCountyByGoal,
} from '../utils/spatialEngine';

interface LeftPanelProps {
  open: boolean;
  activeTab: 'filter' | 'advisor' | 'wishlist';
  scale: ViewScale;
  activeCity: CityInfo;
  counties: Record<string, CountyInfo>;
  selectedCountyCode: string | null;
  provinceGoal: ProvinceGoal;
  hsrOrigin: HsrOrigin;
  provinceFilters: ProvinceFilters;
  workHubs: WorkHub[];
  workAnchor: { name: string; lon: number; lat: number; isCustom?: boolean };
  pickingWorkHub: boolean;
  cityFilters: CityFilters;
  atmosphereLens: CityAtmosphereLens;
  showPricePills: boolean;
  commute: CommuteComputation;
  matchedCompounds: RentalCompound[];
  selectedCompoundId: string | null;
  favoriteCompounds: RentalCompound[];
  favoriteIds: Set<string>;
  shortlistCompounds: RentalCompound[];
  shortlistFunnel: ShortlistFunnelFilters;
  sampledHeightsMap: Record<string, number[]>;
  messages: AdvisorMessage[];
  advisorLoading: boolean;
  userApiConfig: UserApiConfig;
  serverAdvisorReady: boolean;
  onSaveUserApiConfig: (cfg: UserApiConfig) => void;
  onToggleOpen: (open: boolean) => void;
  onChangeTab: (tab: 'filter' | 'advisor' | 'wishlist') => void;
  onChangeGoal: (g: ProvinceGoal) => void;
  onChangeHsrOrigin: (o: HsrOrigin) => void;
  onChangeProvinceFilters: (f: ProvinceFilters) => void;
  onResetProvinceFilters: () => void;
  onSelectCounty: (adcode: string, enterCity?: boolean) => void;
  onFocusCityCounty: (adcode: string | null) => void;
  onSelectWorkHub: (hub: WorkHub) => void;
  onSetCustomWorkAnchor: (anchor: { name: string; lon: number; lat: number }) => void;
  onTogglePickWorkHub: () => void;
  onChangeCityFilters: (f: CityFilters) => void;
  onChangeAtmosphereLens: (l: CityAtmosphereLens) => void;
  onTogglePricePills: () => void;
  onSelectCompound: (c: RentalCompound) => void;
  onToggleFavorite: (compoundId: string) => void;
  onSeedShortlistFromMatched: () => void;
  onClearShortlist: () => void;
  onChangeShortlistFunnel: (f: ShortlistFunnelFilters) => void;
  onTogglePK: (entry: PKEntry) => void;
  onSendAdvisor: (query: string) => void;
  onSelectRecommendation: (rec: AdvisorRecommendation) => void;
}

const STARTER_PROMPTS = [
  '想从杭州东出发坐高铁 1 小时内找一个极静、水质好、有森林公园的县城旅居',
  '我在滨江高新上班，想找地铁 30 分钟内、月租 3200 以内、吃喝逛街方便的小区',
  '推荐宁波南部商务区附近靠近万达广场和地铁站的高性价比租房小区',
];

function renderMarkdownLite(text: string) {
  return text.split('\n').map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    const isBullet = trimmed.startsWith('- ') || trimmed.startsWith('• ');
    const content = isBullet ? trimmed.slice(2) : line;
    const parts = content.split(/(\*\*[^*]+\*\*)/g);
    const rendered = parts.map((p, j) =>
      p.startsWith('**') && p.endsWith('**') ? (
        <strong key={j} className="font-bold text-[#1D1D1F]">
          {p.slice(2, -2)}
        </strong>
      ) : (
        <span key={j}>{p}</span>
      )
    );
    if (isBullet) {
      return (
        <div key={i} className="pl-3 relative text-[11.8px] leading-relaxed text-[#3A3A3C]">
          <span className="absolute left-0 text-[#007AFF] font-bold">·</span>
          {rendered}
        </div>
      );
    }
    return (
      <p key={i} className="text-[11.8px] leading-relaxed text-[#2C2C2E]">
        {rendered}
      </p>
    );
  });
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  open,
  activeTab,
  scale,
  activeCity,
  counties,
  selectedCountyCode,
  provinceGoal,
  hsrOrigin,
  provinceFilters,
  workHubs,
  workAnchor,
  pickingWorkHub,
  cityFilters,
  atmosphereLens,
  showPricePills,
  commute,
  matchedCompounds,
  selectedCompoundId,
  favoriteCompounds,
  favoriteIds,
  shortlistCompounds,
  shortlistFunnel,
  sampledHeightsMap,
  messages,
  advisorLoading,
  userApiConfig,
  serverAdvisorReady,
  onSaveUserApiConfig,
  onToggleOpen,
  onChangeTab,
  onChangeGoal,
  onChangeHsrOrigin,
  onChangeProvinceFilters,
  onResetProvinceFilters,
  onSelectCounty,
  onFocusCityCounty,
  onSelectWorkHub,
  onSetCustomWorkAnchor,
  onTogglePickWorkHub,
  onChangeCityFilters,
  onChangeAtmosphereLens,
  onTogglePricePills,
  onSelectCompound,
  onToggleFavorite,
  onSeedShortlistFromMatched,
  onClearShortlist,
  onChangeShortlistFunnel,
  onTogglePK,
  onSendAdvisor,
  onSelectRecommendation,
}) => {
  const [chatInput, setChatInput] = useState('');
  const [countySearch, setCountySearch] = useState('');
  const [workQuery, setWorkQuery] = useState('');
  const [workSearchResults, setWorkSearchResults] = useState<{ name: string; address: string; lon: number; lat: number }[]>([]);
  const [workSearching, setWorkSearching] = useState(false);
  const [apiPanelOpen, setApiPanelOpen] = useState(false);
  const [draftApiKey, setDraftApiKey] = useState(userApiConfig.apiKey);
  const [draftBaseUrl, setDraftBaseUrl] = useState(userApiConfig.baseUrl);
  const [draftModel, setDraftModel] = useState(userApiConfig.model);
  const [apiSavedToast, setApiSavedToast] = useState(false);

  useEffect(() => {
    setDraftApiKey(userApiConfig.apiKey);
    setDraftBaseUrl(userApiConfig.baseUrl);
    setDraftModel(userApiConfig.model);
  }, [userApiConfig]);

  const hasUserKey = Boolean(userApiConfig.apiKey.trim());

  const rankedCounties = useMemo(() => {
    const q = countySearch.trim();
    const list = Object.values(counties).filter((co) => {
      if (q && !co.name.includes(q) && !co.cityName.includes(q)) return false;
      return matchProvinceCounty(co, provinceFilters);
    });
    list.sort((a, b) => scoreCountyByGoal(b, provinceGoal) - scoreCountyByGoal(a, provinceGoal));
    return list;
  }, [counties, countySearch, provinceFilters, provinceGoal]);

  const cityCounties = useMemo(() => {
    return activeCity.countyCodes.map((c) => counties[c]).filter(Boolean);
  }, [activeCity, counties]);

  const handleWorkSearch = async () => {
    const q = workQuery.trim();
    if (!q) return;
    setWorkSearching(true);
    try {
      const hits = await searchWorkDestinations(q, activeCity.code, workHubs, getLandmarksForCity(activeCity.code));
      setWorkSearchResults(hits);
    } finally {
      setWorkSearching(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onToggleOpen(true)}
        className="fixed left-4 top-20 z-25 flex items-center gap-2 px-3.5 py-2.5 rounded-2xl apple-glass text-xs font-bold text-[#1D1D1F] hover:bg-white transition-all"
      >
        <SlidersHorizontal className="w-3.5 h-3.5 text-[#007AFF]" />
        <span>选房工作台 ({favoriteCompounds.length})</span>
        <ChevronRight className="w-3.5 h-3.5 text-[#6E6E73]" />
      </button>
    );
  }

  return (
    <aside className="fixed left-[18px] top-[18px] bottom-[18px] w-[338px] max-w-[calc(100vw-36px)] z-25 rounded-[22px] apple-glass flex flex-col overflow-hidden">
      {/* Top 3-Tab Switcher + Collapse */}
      <div className="px-3.5 pt-3.5 pb-2.5 border-b border-black/5 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-0.5 bg-[#767680]/10 p-0.5 rounded-full flex-1">
          <button
            type="button"
            onClick={() => onChangeTab('filter')}
            className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-full text-[11px] font-bold transition-all ${
              activeTab === 'filter' ? 'bg-white text-[#1D1D1F] shadow-sm' : 'text-[#6E6E73]'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{scale === 'province' ? '省域筛选' : '简洁选房'}</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('advisor')}
            className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-full text-[11px] font-bold transition-all ${
              activeTab === 'advisor' ? 'bg-white text-[#007AFF] shadow-sm' : 'text-[#6E6E73]'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            <span>买手·缩圈</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('wishlist')}
            className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold transition-all ${
              activeTab === 'wishlist' ? 'bg-white text-[#B45309] shadow-sm' : 'text-[#6E6E73]'
            }`}
          >
            <Star className={`w-3 h-3 ${activeTab === 'wishlist' ? 'fill-[#F59E0B] text-[#F59E0B]' : ''}`} />
            <span>{favoriteCompounds.length}</span>
          </button>
        </div>
        <button
          type="button"
          aria-label="收起左侧面板"
          onClick={() => onToggleOpen(false)}
          className="p-1.5 rounded-full hover:bg-black/5 text-[#6E6E73]"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      {/* TAB 1: SPATIAL FILTER */}
      {activeTab === 'filter' ? (
        <div className="flex-1 overflow-y-auto apple-scroll px-4 py-3.5 space-y-3.5">
          {scale === 'province' ? (
            <>
              <div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#34C759]/15 text-[#1E7E34]">
                  第 1 步 · 全省旅居选城
                </span>
                <h2 className="text-[19px] font-bold tracking-tight text-[#1D1D1F] mt-1.5">
                  浙江省 90 区县山海选址
                </h2>
                <p className="text-[12px] text-[#6E6E73] mt-0.5 leading-snug">
                  先选出心仪的城市或县城；点击任意区县“进城选房”立即切换为租房聚光灯模式
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'sojourn', title: '旅居慢生活', sub: '极静 · 好水 · 森林' },
                    { id: 'career', title: '职场发展', sub: '高新 · 上市 · 收入' },
                    { id: 'wellness', title: '康养宜居', sub: '三甲 · 养老 · 安静' },
                    { id: 'costValue', title: '低成本安家', sub: '高结余 · 物价友好' },
                  ] as { id: ProvinceGoal; title: string; sub: string }[]
                ).map((g) => {
                  const active = provinceGoal === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => onChangeGoal(g.id)}
                      className={`text-left p-2.5 rounded-2xl border transition-all ${
                        active ? 'bg-white border-[#248A3D]/40 shadow-sm' : 'bg-white/60 border-black/5 hover:bg-white'
                      }`}
                    >
                      <div className={`text-xs font-bold ${active ? 'text-[#1E7E34]' : 'text-[#1D1D1F]'}`}>
                        {g.title}
                      </div>
                      <div className="text-[10.5px] text-[#6E6E73] mt-0.5">{g.sub}</div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between bg-white/75 border border-black/5 rounded-xl p-2">
                <span className="text-[11.5px] font-bold text-[#3A3A3C] flex items-center gap-1.5">
                  <TrainFront className="w-3.5 h-3.5 text-[#007AFF]" />
                  高铁圈出发站
                </span>
                <div className="flex items-center gap-1 bg-[#767680]/10 p-0.5 rounded-full">
                  <button
                    type="button"
                    onClick={() => onChangeHsrOrigin('hangzhou')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      hsrOrigin === 'hangzhou' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73]'
                    }`}
                  >
                    杭州东
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeHsrOrigin('shanghai')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      hsrOrigin === 'shanghai' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73]'
                    }`}
                  >
                    上海虹桥
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#6E6E73]">
                    硬核过滤（命中 {rankedCounties.length}/90）
                  </span>
                  <button
                    type="button"
                    onClick={onResetProvinceFilters}
                    className="text-[11px] font-semibold text-[#007AFF] flex items-center gap-0.5 hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重置
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { key: 'quiet52', label: '极静 ≤52dB' },
                      { key: 'goodWater', label: 'Ⅰ-Ⅱ类好水' },
                      { key: 'hasForest', label: '森林公园 ≥1' },
                      { key: 'hasGrade3', label: '有三甲医院' },
                      { key: 'hsrHz60', label: '高铁至杭 ≤1h' },
                      { key: 'hsrSh90', label: '高铁至沪 ≤1.5h' },
                      { key: 'highSavings', label: '高结余 ≥36%' },
                    ] as { key: keyof ProvinceFilters; label: string }[]
                  ).map((chip) => {
                    const on = provinceFilters[chip.key];
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => onChangeProvinceFilters({ ...provinceFilters, [chip.key]: !on })}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                          on
                            ? 'bg-[#007AFF]/12 text-[#0062CC] border-[#007AFF]/30'
                            : 'bg-white/70 text-[#3A3A3C] border-black/5 hover:bg-white'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <input
                type="text"
                value={countySearch}
                onChange={(e) => setCountySearch(e.target.value)}
                placeholder="筛选县城或地市名称（如 桐庐、安吉、宁波）"
                className="w-full px-3 py-2 rounded-xl bg-white/80 border border-black/5 text-xs outline-none focus:border-[#007AFF]"
              />

              <div className="space-y-2">
                {rankedCounties.slice(0, 20).map((co, idx) => {
                  const selected = co.adcode === selectedCountyCode;
                  const hsrMin = hsrOrigin === 'shanghai' ? co.hsr.toShanghaiMin : co.hsr.toHangzhouMin;
                  return (
                    <div
                      key={co.adcode}
                      onClick={() => onSelectCounty(co.adcode, false)}
                      className={`p-3 rounded-2xl border cursor-pointer transition-all ${
                        selected
                          ? 'bg-white border-[#007AFF] shadow-md'
                          : idx < 2
                          ? 'bg-white/95 border-[#34C759]/35 shadow-sm'
                          : 'bg-white/75 border-black/5 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-bold text-[13.5px] text-[#1D1D1F]">
                          <span
                            className={`w-5 h-5 rounded-md text-[11px] font-extrabold flex items-center justify-center text-white ${
                              idx < 2 ? 'bg-[#248A3D]' : 'bg-[#1D1D1F]'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span>
                            {co.name} · {co.cityName.replace('市', '')}
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#1E7E34] tabular-nums">高铁 {hsrMin} min</span>
                      </div>

                      <div className="flex flex-wrap gap-1 mt-2">
                        <span className="px-1.5 py-0.5 rounded bg-[#34C759]/12 text-[#1B7A34] text-[10.5px] font-semibold">
                          {co.metrics.noiseDb} dB
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#007AFF]/10 text-[#0062CC] text-[10.5px] font-semibold">
                          {co.metrics.waterLabel}
                        </span>
                        {co.metrics.forestParks > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F2F2F7] text-[#3A3A3C] text-[10.5px] font-semibold">
                            森林 {co.metrics.forestParks}处
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-[#F2F2F7] text-[#3A3A3C] text-[10.5px] font-semibold">
                          结余 {co.metrics.savingsRate}%
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#515154] truncate">{co.verdict.headline}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectCounty(co.adcode, true);
                          }}
                          className="shrink-0 text-[11px] font-bold text-[#007AFF] hover:underline"
                        >
                          进城选房 →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              {/* UNIFIED 11-CITY RENTAL & SPOTLIGHT FUNNEL */}
              <div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#007AFF]/12 text-[#0062CC]">
                  第 2 步 · {activeCity.name}实景聚光灯
                </span>
                <h2 className="text-[18px] font-bold tracking-tight text-[#1D1D1F] mt-1.5">
                  地图价格直显 · 点地铁或小区选房
                </h2>
                <p className="text-[11.5px] text-[#6E6E73] mt-0.5 leading-snug">
                  可点小区看 2km 真实店名，也可直接点击地铁站亮起线路与 800m 步行选房圈
                </p>
              </div>

              {/* District / County Quick Pills */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-[#6E6E73]">
                  区县定位（点击直达当地街道与价格胶囊）
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => onFocusCityCounty(null)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                      !cityFilters.selectedCountyAdcode
                        ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                        : 'bg-white/75 text-[#3A3A3C] border-black/5 hover:bg-white'
                    }`}
                  >
                    全城
                  </button>
                  {cityCounties.map((co) => {
                    const active = cityFilters.selectedCountyAdcode === co.adcode;
                    return (
                      <button
                        key={co.adcode}
                        type="button"
                        onClick={() => onFocusCityCounty(co.adcode)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                          active
                            ? 'bg-[#007AFF] text-white border-[#007AFF] shadow-sm'
                            : 'bg-white/75 text-[#3A3A3C] border-black/5 hover:bg-white'
                        }`}
                      >
                        {co.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4-Mode Atmosphere Heatmap Lens (Clean / Dining / Malls / Dual) */}
              <div className="bg-white/80 border border-black/5 rounded-2xl p-1.5 grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'clean', label: '清爽', icon: null },
                    { id: 'dining', label: '餐饮', icon: <Flame className="w-3 h-3" /> },
                    { id: 'malls', label: '商场', icon: <ShoppingBag className="w-3 h-3" /> },
                    { id: 'dual', label: '双热力', icon: <Layers className="w-3 h-3" /> },
                  ] as { id: CityAtmosphereLens; label: string; icon: React.ReactNode }[]
                ).map((l) => {
                  const active = atmosphereLens === l.id;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => onChangeAtmosphereLens(l.id)}
                      className={`py-1.5 rounded-xl text-[10.5px] font-bold flex items-center justify-center gap-0.5 transition-all ${
                        active
                          ? l.id === 'dining'
                            ? 'bg-[#FF6B35] text-white shadow-sm'
                            : l.id === 'malls'
                            ? 'bg-[#AF52DE] text-white shadow-sm'
                            : l.id === 'dual'
                            ? 'bg-gradient-to-r from-[#FF6B35] to-[#AF52DE] text-white shadow-sm'
                            : 'bg-[#007AFF] text-white shadow-sm'
                          : 'bg-[#F2F2F7] text-[#48484A] hover:text-[#1D1D1F]'
                      }`}
                    >
                      {l.icon}
                      <span>{l.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Streamlined Rent Budget + Price Capsule Switch + Elevator Toggle */}
              <div className="bg-white/85 border border-black/5 rounded-2xl p-3 space-y-2.5">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-[#3A3A3C]">整租一居月租上限</span>
                    <span className="text-[#007AFF] font-bold tabular-nums">
                      {cityFilters.maxRent >= 6000 ? '不限预算' : `≤ ¥${cityFilters.maxRent.toLocaleString()}/月`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1000}
                    max={6000}
                    step={200}
                    value={cityFilters.maxRent}
                    onChange={(e) => onChangeCityFilters({ ...cityFilters, maxRent: Number(e.target.value) })}
                    className="w-full accent-[#007AFF]"
                  />
                </div>

                {/* Price pill & elevator quick pills */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  <button
                    type="button"
                    onClick={onTogglePricePills}
                    className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                      showPricePills
                        ? 'bg-[#007AFF]/12 text-[#0062CC] border-[#007AFF]/30'
                        : 'bg-[#F2F2F7] text-[#515154] border-black/5'
                    }`}
                  >
                    💰 地图价格胶囊
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeCityFilters({ ...cityFilters, onlyElevator: !cityFilters.onlyElevator })}
                    className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                      cityFilters.onlyElevator
                        ? 'bg-[#248A3D]/14 text-[#1E7E34] border-[#248A3D]/35'
                        : 'bg-[#F2F2F7] text-[#515154] border-black/5'
                    }`}
                  >
                    🛗 仅看电梯
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeCityFilters({ ...cityFilters, onlyInBudget: !cityFilters.onlyInBudget })}
                    className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                      cityFilters.onlyInBudget
                        ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                        : 'bg-[#F2F2F7] text-[#515154] border-black/5'
                    }`}
                  >
                    只显预算内
                  </button>
                </div>

                {/* Commute Mode + Amap Search Input */}
                <div className="pt-1.5 border-t border-black/5 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-bold text-[#3A3A3C] flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#007AFF]" />
                    上班点通勤计算
                  </span>
                  <div className="flex items-center gap-1 bg-[#767680]/10 p-0.5 rounded-full">
                    <button
                      type="button"
                      onClick={() => onChangeCityFilters({ ...cityFilters, useCommute: false })}
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                        !cityFilters.useCommute ? 'bg-white text-[#1D1D1F] shadow-sm' : 'text-[#6E6E73]'
                      }`}
                    >
                      漫游
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeCityFilters({ ...cityFilters, useCommute: true })}
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                        cityFilters.useCommute ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73]'
                      }`}
                    >
                      按上班点
                    </button>
                  </div>
                </div>

                {cityFilters.useCommute && (
                  <div className="space-y-2 pt-1">
                    {/* Amap Real Place Search for Work Destination */}
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={workQuery}
                        onChange={(e) => setWorkQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && void handleWorkSearch()}
                        placeholder="高德搜公司/园区（如 网易/西湖）"
                        className="flex-1 px-2.5 py-1.5 rounded-xl bg-[#F2F2F7] text-[11px] outline-none focus:bg-white focus:ring-1 focus:ring-[#007AFF]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleWorkSearch()}
                        disabled={workSearching}
                        className="px-2 py-1.5 rounded-xl bg-[#007AFF] text-white text-[11px] font-bold"
                      >
                        <Search className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {workSearchResults.length > 0 && (
                      <div className="max-h-32 overflow-y-auto apple-scroll space-y-1 bg-white rounded-xl p-1.5 border border-black/10">
                        {workSearchResults.map((hit) => (
                          <button
                            key={hit.name + hit.lon}
                            type="button"
                            onClick={() => {
                              onSetCustomWorkAnchor({ name: hit.name, lon: hit.lon, lat: hit.lat });
                              setWorkSearchResults([]);
                              setWorkQuery(hit.name);
                            }}
                            className="w-full text-left px-2 py-1 rounded-lg hover:bg-[#007AFF]/10 text-[11px]"
                          >
                            <div className="font-bold text-[#1D1D1F] truncate">{hit.name}</div>
                            <div className="text-[9.5px] text-[#6E6E73] truncate">{hit.address}</div>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <select
                        value={
                          workAnchor.isCustom
                            ? '__custom__'
                            : workHubs.find((h) => h.name === workAnchor.name)?.id || ''
                        }
                        onChange={(e) => {
                          const found = workHubs.find((h) => h.id === e.target.value);
                          if (found) onSelectWorkHub(found);
                        }}
                        className="flex-1 px-2.5 py-1.5 rounded-xl bg-[#F2F2F7] text-[11px] font-semibold text-[#1D1D1F] outline-none"
                      >
                        {workAnchor.isCustom && <option value="__custom__">📍 {workAnchor.name}</option>}
                        {workHubs.map((hub) => (
                          <option key={hub.id} value={hub.id}>
                            {hub.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={onTogglePickWorkHub}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold shrink-0 ${
                          pickingWorkHub ? 'bg-[#007AFF] text-white' : 'bg-[#007AFF]/10 text-[#0062CC]'
                        }`}
                      >
                        {pickingWorkHub ? '点地图…' : '点选'}
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-semibold">
                        <span className="text-[#515154]">通勤上限</span>
                        <span className="text-[#007AFF] font-bold">≤ {cityFilters.maxCommuteMin} 分钟</span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={60}
                        step={5}
                        value={cityFilters.maxCommuteMin}
                        onChange={(e) => onChangeCityFilters({ ...cityFilters, maxCommuteMin: Number(e.target.value) })}
                        className="w-full accent-[#007AFF]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 1-Click Sort Pills */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-[#6E6E73]">
                  <span>推荐小区（命中 {matchedCompounds.length} 个）</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { id: 'recommended', label: '综合宜居' },
                      { id: 'vibrant', label: '🔥吃喝逛街旺' },
                      { id: 'cheapest', label: '💰租金低' },
                      { id: 'transit', label: '🚇交通近' },
                      { id: 'quiet', label: '🌿最安静' },
                    ] as { id: CitySortMode; label: string }[]
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onChangeCityFilters({ ...cityFilters, sortBy: st.id })}
                      className={`px-2 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                        cityFilters.sortBy === st.id
                          ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                          : 'bg-white/75 text-[#48484A] border-black/5 hover:bg-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Streamlined Compound Cards */}
              <div className="space-y-2">
                {matchedCompounds.slice(0, 24).map((cp, idx) => {
                  const active = cp.id === selectedCompoundId;
                  const fav = favoriteIds.has(cp.id);
                  const prof = inferCompoundHousingProfile(cp, sampledHeightsMap[cp.id]);
                  const cMin = cityFilters.useCommute ? commute.compoundMinutes.get(cp.id) : undefined;
                  return (
                    <div
                      key={cp.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectCompound(cp)}
                      onKeyDown={(e) => e.key === 'Enter' && onSelectCompound(cp)}
                      className={`w-full text-left p-2.5 rounded-2xl border cursor-pointer transition-all ${
                        active ? 'bg-white border-[#FF9500] shadow-md' : 'bg-white/80 border-black/5 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[13px] text-[#1D1D1F] truncate">
                          {idx + 1}. {cp.name}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-xs font-bold text-[#007AFF] tabular-nums">
                            ¥{cp.estRent.toLocaleString()}/月
                          </span>
                          <button
                            type="button"
                            aria-label="收藏小区"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(cp.id);
                            }}
                            className="p-0.5 rounded-full hover:bg-[#F59E0B]/15"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${fav ? 'fill-[#F59E0B] text-[#F59E0B]' : 'text-[#A1A1AA]'}`}
                            />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10.5px] text-[#6E6E73] mt-0.5">
                        <span>
                          {cp.county} · {prof.elevatorBadge} · 合租¥{cp.rentShared}
                        </span>
                        <span>
                          {cp.transitKind === 'hsr'
                            ? `${cp.metroName} ${cp.metroKm}km`
                            : `${cp.metroName}站 ${cp.metroKm < 1 ? `${Math.round(cp.metroKm * 1000)}m` : `${cp.metroKm}km`}`}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1 mt-1.5 text-[10px]">
                        {cMin !== undefined && (
                          <span className="px-1.5 py-0.5 rounded bg-[#007AFF]/10 text-[#0062CC] font-bold">
                            通勤{cMin}分
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-[#FF6B35]/12 text-[#C2410C] font-semibold">
                          🔥餐饮{cp.diningCount18}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#AF52DE]/12 text-[#6B21A8] font-semibold">
                          🛍️{cp.nearestMallName.slice(0, 6)} {cp.nearestMallKm}km
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#34C759]/12 text-[#1B7A34] font-semibold">
                          {cp.noiseDb}dB
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : activeTab === 'advisor' ? (
        /* TAB 2: AI ADVISOR + ZERO-BARRIER DYNAMIC SHORTLIST FUNNEL */
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto apple-scroll px-3.5 py-3 space-y-3">
            {/* Engine Status & BYOK (Bring Your Own API Key) Bar */}
            <div className="bg-white/90 border border-black/8 rounded-2xl p-2.5 space-y-2 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      hasUserKey ? 'bg-[#10B981]' : serverAdvisorReady ? 'bg-[#007AFF]' : 'bg-[#F59E0B]'
                    }`}
                  />
                  <span className="text-[11px] font-bold text-[#1D1D1F] truncate">
                    {hasUserKey
                      ? `个人 API · ${userApiConfig.model || 'deepseek-chat'}`
                      : serverAdvisorReady
                      ? '本机服务端 DeepSeek'
                      : '内置免费空间引擎（免 Key）'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setApiPanelOpen((v) => !v)}
                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold border transition-all ${
                    apiPanelOpen || hasUserKey
                      ? 'bg-[#007AFF]/10 text-[#0062CC] border-[#007AFF]/25'
                      : 'bg-[#F8FAFC] text-[#3A3A3C] border-black/8 hover:bg-white'
                  }`}
                >
                  <KeyRound className="w-3 h-3" />
                  {hasUserKey ? '修改个人 API' : '配置个人 API'}
                </button>
              </div>

              {apiPanelOpen && (
                <div className="pt-2 border-t border-black/6 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-bold text-[#3A3A3C]">
                      自带大模型 API（OpenAI 兼容格式）
                    </span>
                    <button
                      type="button"
                      onClick={() => setApiPanelOpen(false)}
                      className="text-[#8E8E93] hover:text-[#1D1D1F] p-0.5"
                      title="收起"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Quick Provider Presets */}
                  <div className="flex flex-wrap gap-1">
                    {[
                      {
                        label: 'DeepSeek',
                        baseUrl: 'https://api.deepseek.com/v1/chat/completions',
                        model: 'deepseek-chat',
                      },
                      {
                        label: 'OpenAI',
                        baseUrl: 'https://api.openai.com/v1/chat/completions',
                        model: 'gpt-4o-mini',
                      },
                      {
                        label: '硅基流动',
                        baseUrl: 'https://api.siliconflow.cn/v1/chat/completions',
                        model: 'deepseek-ai/DeepSeek-V3',
                      },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setDraftBaseUrl(preset.baseUrl);
                          setDraftModel(preset.model);
                        }}
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] transition-colors"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <input
                      type="password"
                      value={draftApiKey}
                      onChange={(e) => setDraftApiKey(e.target.value)}
                      placeholder="粘贴你的 API Key（如 sk-...）"
                      autoComplete="off"
                      className="w-full px-2.5 py-1.5 rounded-xl bg-[#F8FAFC] border border-black/10 text-[11px] outline-none focus:border-[#007AFF] focus:bg-white"
                    />
                    <input
                      type="text"
                      value={draftBaseUrl}
                      onChange={(e) => setDraftBaseUrl(e.target.value)}
                      placeholder="接口地址（如 https://api.deepseek.com/v1/chat/completions）"
                      className="w-full px-2.5 py-1.5 rounded-xl bg-[#F8FAFC] border border-black/10 text-[11px] outline-none focus:border-[#007AFF] focus:bg-white"
                    />
                    <input
                      type="text"
                      value={draftModel}
                      onChange={(e) => setDraftModel(e.target.value)}
                      placeholder="模型名称（如 deepseek-chat）"
                      className="w-full px-2.5 py-1.5 rounded-xl bg-[#F8FAFC] border border-black/10 text-[11px] outline-none focus:border-[#007AFF] focus:bg-white"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSaveUserApiConfig({
                          apiKey: draftApiKey.trim(),
                          baseUrl: draftBaseUrl.trim() || 'https://api.deepseek.com/v1/chat/completions',
                          model: draftModel.trim() || 'deepseek-chat',
                        });
                        setApiSavedToast(true);
                        window.setTimeout(() => setApiSavedToast(false), 1800);
                        setApiPanelOpen(false);
                      }}
                      className="flex-1 py-1.5 rounded-xl bg-[#007AFF] hover:bg-[#0062CC] text-white text-[11px] font-bold transition-colors flex items-center justify-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      保存并启用
                    </button>
                    {hasUserKey && (
                      <button
                        type="button"
                        onClick={() => {
                          const cleared = {
                            apiKey: '',
                            baseUrl: 'https://api.deepseek.com/v1/chat/completions',
                            model: 'deepseek-chat',
                          };
                          setDraftApiKey('');
                          setDraftBaseUrl(cleared.baseUrl);
                          setDraftModel(cleared.model);
                          onSaveUserApiConfig(cleared);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] text-[11px] font-bold transition-colors"
                      >
                        清除
                      </button>
                    )}
                  </div>

                  <p className="text-[10px] text-[#6E6E73] leading-relaxed">
                    🔒 仅保存在你当前浏览器的 <code className="font-mono">localStorage</code>，由浏览器直连你选择的模型服务商，绝不经过本项目服务器；线上公开演示默认不消耗作者 Key。
                  </p>
                </div>
              )}

              {apiSavedToast && (
                <div className="text-[10.5px] font-bold text-[#059669]">
                  ✓ 已保存到本机浏览器，下次发送对话即生效
                </div>
              )}
            </div>

            {/* Dynamic Funnel Shortlist Card */}
            <div className="bg-white/90 border border-[#10B981]/30 rounded-2xl p-2.5 space-y-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-[#065F46] flex items-center gap-1">
                  <Filter className="w-3.5 h-3.5" />
                  备选缩圈漏斗池（{shortlistCompounds.length} 个候选）
                </span>
                {shortlistCompounds.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearShortlist}
                    className="text-[10px] font-bold text-[#6E6E73] hover:text-[#1D1D1F]"
                  >
                    清空
                  </button>
                )}
              </div>

              {shortlistCompounds.length === 0 ? (
                <div className="space-y-1.5">
                  <p className="text-[10.5px] text-[#515154] leading-snug">
                    发送一句找房需求，或点下方按钮导入当前筛出小区，即可用一键漏斗把候选从 10 个逐步缩圈至 2~3 个：
                  </p>
                  <button
                    type="button"
                    onClick={onSeedShortlistFromMatched}
                    className="w-full py-1.5 rounded-xl bg-[#10B981]/14 hover:bg-[#10B981]/22 text-[#065F46] text-[11px] font-bold transition-all"
                  >
                    一键导入当前前 {Math.min(10, matchedCompounds.length)} 个小区进缩圈池
                  </button>
                </div>
              ) : (
                <>
                  {/* 1-Click Funnel Filter Chips */}
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { k: 'onlyElevator', label: '🛗只留电梯房' },
                        { k: 'metro10Min', label: '🚇地铁≤800m' },
                        { k: 'highTakeout', label: '🌙夜宵外卖旺' },
                        { k: 'quiet525', label: '🌿安静≤52.5dB' },
                        { k: 'hasMall15', label: '🛍️1.5km有商场' },
                      ] as { k: keyof ShortlistFunnelFilters; label: string }[]
                    ).map((fc) => {
                      const on = shortlistFunnel[fc.k];
                      return (
                        <button
                          key={fc.k}
                          type="button"
                          onClick={() => onChangeShortlistFunnel({ ...shortlistFunnel, [fc.k]: !on })}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-all ${
                            on
                              ? 'bg-[#10B981] text-white border-[#10B981]'
                              : 'bg-[#F8FAFC] text-[#3A3A3C] border-black/8 hover:bg-white'
                          }`}
                        >
                          {fc.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1 max-h-40 overflow-y-auto apple-scroll">
                    {shortlistCompounds.map((cp) => {
                      const prof = inferCompoundHousingProfile(cp, sampledHeightsMap[cp.id]);
                      const fav = favoriteIds.has(cp.id);
                      return (
                        <div
                          key={cp.id}
                          onClick={() => onSelectCompound(cp)}
                          className={`flex items-center justify-between px-2 py-1.5 rounded-xl cursor-pointer text-[11px] border transition-all ${
                            cp.id === selectedCompoundId
                              ? 'bg-[#FFFBEB] border-[#FF9500]'
                              : 'bg-[#F8FAFC] hover:bg-white border-black/5'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#1D1D1F] truncate">
                              {cp.name} · <span className="text-[#007AFF]">¥{cp.estRent}</span>
                            </div>
                            <div className="text-[9.5px] text-[#6E6E73] truncate">
                              {prof.elevatorBadge} · 地铁{Math.round(cp.metroKm * 1000)}m · 餐饮{cp.diningCount18}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(cp.id);
                            }}
                            className="p-1 shrink-0"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${fav ? 'fill-[#F59E0B] text-[#F59E0B]' : 'text-[#CBD5E1]'}`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {messages.length === 0 ? (
              <div className="space-y-2.5">
                <div className="bg-white/85 border border-black/5 rounded-2xl p-3 text-xs text-[#3A3A3C] leading-relaxed">
                  <div className="font-bold text-[#1D1D1F] mb-1">零门槛 AI 空间买手（支持连续微调）</div>
                  不用会写提示词——点一句下方示例就能开始，之后点微调胶囊即可动态改亮地图聚光灯。
                </div>
                <div className="space-y-1.5">
                  {STARTER_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onSendAdvisor(q)}
                      className="w-full text-left p-2.5 rounded-xl bg-white/80 hover:bg-white border border-black/5 text-[11.5px] text-[#1D1D1F] leading-snug transition-all"
                    >
                      “{q}”
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[95%] rounded-2xl px-3.5 py-2.5 ${
                      msg.role === 'user'
                        ? 'bg-[#007AFF] text-white text-xs font-medium'
                        : 'bg-white/90 border border-black/5 shadow-sm space-y-1.5'
                    }`}
                  >
                    {msg.role === 'user' ? msg.text : renderMarkdownLite(msg.text)}
                  </div>

                  {msg.recommendations && msg.recommendations.length > 0 && (
                    <div className="w-full mt-1.5 space-y-1">
                      {msg.recommendations.map((rec, idx) => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => onSelectRecommendation(rec)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/95 hover:bg-[#007AFF]/5 border border-[#007AFF]/20 text-left text-xs transition-all"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#1D1D1F] truncate">
                              {idx + 1}. {rec.label}
                            </div>
                            {rec.subtitle && (
                              <div className="text-[10.5px] text-[#6E6E73] truncate">{rec.subtitle}</div>
                            )}
                          </div>
                          <span className="text-[11px] font-bold text-[#007AFF] shrink-0 ml-2">聚光灯 →</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Zero-Typing Suggested Follow-Up Pills */}
                  {msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && (
                    <div className="w-full mt-1.5 flex flex-wrap gap-1">
                      {msg.suggestedFollowUps.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          disabled={advisorLoading}
                          onClick={() => onSendAdvisor(chip)}
                          className="px-2.5 py-1 rounded-full bg-white hover:bg-[#007AFF] hover:text-white border border-[#007AFF]/30 text-[10.5px] font-bold text-[#0062CC] transition-all"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {advisorLoading && (
              <div className="flex items-center gap-2 text-xs text-[#6E6E73] py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#007AFF]" />
                <span>正在结合上下文重新缩圈调亮聚光灯…</span>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = chatInput.trim();
              if (!q || advisorLoading) return;
              setChatInput('');
              onSendAdvisor(q);
            }}
            className="p-3 border-t border-black/5 bg-white/60 flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="继续提要求（如：降500、只要电梯房、靠西湖）…"
              className="flex-1 px-3 py-2 rounded-xl bg-white border border-black/10 text-xs outline-none focus:border-[#007AFF]"
            />
            <button
              type="submit"
              disabled={advisorLoading || !chatInput.trim()}
              className="p-2 rounded-xl bg-[#007AFF] text-white disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      ) : (
        /* TAB 3: LOCALSTORAGE PERSISTENT WISHLIST */
        <div className="flex-1 overflow-y-auto apple-scroll px-4 py-3.5 space-y-3">
          <div>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#B45309]">
              ⭐ 本地持久化心愿单（刷新页面不丢失）
            </span>
            <h2 className="text-[18px] font-bold tracking-tight text-[#1D1D1F] mt-1.5">
              已收藏 {favoriteCompounds.length} 个意向小区
            </h2>
            <p className="text-[11.5px] text-[#6E6E73] mt-0.5">
              可随时切回查看聚光灯实景，或一键送入横向 PK 雷达对比
            </p>
          </div>

          {favoriteCompounds.length === 0 ? (
            <div className="bg-white/80 border border-black/5 rounded-2xl p-4 text-center space-y-2">
              <Star className="w-7 h-7 text-[#F59E0B] mx-auto opacity-70" />
              <div className="text-xs font-bold text-[#1D1D1F]">心愿单还是空的</div>
              <p className="text-[11px] text-[#6E6E73] leading-relaxed">
                在左侧列表、备选池或右侧小区详情卡上点击 ⭐ 图标，即可将心仪小区收藏到此处长期对照。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {favoriteCompounds.map((cp) => {
                const prof = inferCompoundHousingProfile(cp, sampledHeightsMap[cp.id]);
                return (
                  <div
                    key={cp.id}
                    className="p-3 rounded-2xl bg-white/90 border border-[#F59E0B]/30 space-y-2 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectCompound(cp)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="font-bold text-[13.5px] text-[#1D1D1F] truncate hover:text-[#007AFF]">
                          {cp.name}
                        </div>
                        <div className="text-[10.5px] text-[#6E6E73] truncate">
                          {cp.county} · {prof.elevatorBadge} · 地铁{cp.metroName}({cp.metroKm}km)
                        </div>
                      </button>
                      <span className="text-xs font-bold text-[#007AFF] shrink-0 tabular-nums">
                        ¥{cp.estRent.toLocaleString()}/月
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 border-t border-black/5">
                      <button
                        type="button"
                        onClick={() => onSelectCompound(cp)}
                        className="flex-1 py-1 rounded-xl bg-[#007AFF]/10 hover:bg-[#007AFF] hover:text-white text-[#0062CC] text-[11px] font-bold transition-colors"
                      >
                        开启聚光灯
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onTogglePK({
                            id: cp.id,
                            kind: 'compound',
                            title: cp.name,
                            subtitle: `${cp.county} · ¥${cp.estRent}/月`,
                            compound: cp,
                          })
                        }
                        className="px-2.5 py-1 rounded-xl bg-[#F2F2F7] hover:bg-[#1D1D1F] hover:text-white text-[11px] font-bold text-[#1D1D1F] flex items-center gap-1 transition-colors"
                      >
                        <Scale className="w-3 h-3" />
                        对比
                      </button>
                      <button
                        type="button"
                        aria-label="移出心愿单"
                        onClick={() => onToggleFavorite(cp.id)}
                        className="p-1.5 rounded-xl bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

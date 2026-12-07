import React, { useMemo, useState } from 'react';
import { ChevronDown, Compass, Cpu, Database, MapPin, Search, Star, X } from 'lucide-react';
import { CityInfo, CountyInfo, MallPoi, RentalCompound, ViewScale } from '../types';

interface TopBarProps {
  scale: ViewScale;
  activeCity: CityInfo;
  cities: CityInfo[];
  counties: Record<string, CountyInfo>;
  compounds: RentalCompound[];
  malls: MallPoi[];
  datasetCount: number;
  favoriteCount: number;
  onChangeScale: (s: ViewScale) => void;
  onSelectCity: (cityCode: string) => void;
  onSelectCounty: (adcode: string, enterCity?: boolean) => void;
  onSelectCompound: (compound: RentalCompound) => void;
  onOpenDatasetCatalog: () => void;
  onOpenMcpModal: () => void;
  onOpenWishlist: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  scale,
  activeCity,
  cities,
  counties,
  compounds,
  malls,
  datasetCount,
  favoriteCount,
  onChangeScale,
  onSelectCity,
  onSelectCounty,
  onSelectCompound,
  onOpenDatasetCatalog,
  onOpenMcpModal,
  onOpenWishlist,
}) => {
  const [cityMenuOpen, setCityMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');

  const cityCompoundCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of compounds) {
      map[c.cityCode] = (map[c.cityCode] || 0) + 1;
    }
    return map;
  }, [compounds]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return {
        counties: [] as CountyInfo[],
        compounds: [] as RentalCompound[],
        malls: [] as MallPoi[],
      };
    }
    const matchedCounties = Object.values(counties)
      .filter((c) => c.name.toLowerCase().includes(q) || c.cityName.toLowerCase().includes(q))
      .slice(0, 5);
    const matchedCompounds = compounds
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.county.toLowerCase().includes(q) ||
          c.plate.toLowerCase().includes(q)
      )
      .slice(0, 7);
    const matchedMalls = malls
      .filter((m) => m.name.toLowerCase().includes(q))
      .slice(0, 4);
    return { counties: matchedCounties, compounds: matchedCompounds, malls: matchedMalls };
  }, [query, counties, compounds, malls]);

  const cityNameByCode = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of cities) m[c.code] = c.shortName;
    return m;
  }, [cities]);

  return (
    <header className="fixed top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2 py-1.5 rounded-full apple-glass whitespace-nowrap">
      {/* Brand */}
      <div className="flex items-center gap-1.5 pl-1.5 pr-1 py-1">
        <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#007AFF] to-[#34C759] text-white flex items-center justify-center shadow-sm">
          <Compass className="w-3.5 h-3.5" />
        </span>
        <div className="flex items-baseline gap-1">
          <span className="text-[13px] font-bold tracking-tight text-[#1D1D1F]">栖居浙里</span>
          <span className="text-[11px] font-semibold text-[#6E6E73] hidden 2xl:inline">OpenLivability</span>
        </div>
      </div>

      {/* 2-Stage Intuitive Segmented Switcher */}
      <div className="flex items-center gap-0.5 bg-[#767680]/10 p-0.5 rounded-full">
        {(
          [
            { id: 'province', label: '全省旅居选城' },
            { id: 'city', label: '城市选房聚光灯' },
          ] as { id: ViewScale; label: string }[]
        ).map((item) => {
          const active = scale === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeScale(item.id)}
              className={`px-2.5 py-1 rounded-full text-[11.5px] transition-all ${
                active
                  ? 'bg-white text-[#1D1D1F] font-bold shadow-sm'
                  : 'text-[#48484A] font-semibold hover:text-[#1D1D1F]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 11-City Switcher Popover */}
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            setCityMenuOpen((v) => !v);
            setSearchOpen(false);
          }}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#007AFF]/10 text-[#0062CC] hover:bg-[#007AFF]/15 text-xs font-bold transition-colors"
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>{scale === 'province' ? '浙江 11 市' : activeCity.name}</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-70" />
        </button>

        {cityMenuOpen && (
          <div className="absolute right-0 top-11 w-[360px] rounded-2xl apple-glass p-3 shadow-2xl z-40">
            <div className="flex items-center justify-between px-1 pb-2 mb-2 border-b border-black/5">
              <span className="text-xs font-bold text-[#1D1D1F]">切换浙江 11 地市（全部支持聚光灯选房）</span>
              <button
                type="button"
                onClick={() => setCityMenuOpen(false)}
                className="p-1 rounded-full hover:bg-black/5 text-[#6E6E73]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {cities.map((c) => {
                const isActive = c.code === activeCity.code && scale !== 'province';
                const cnt = cityCompoundCounts[c.code] || 0;
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      onSelectCity(c.code);
                      setCityMenuOpen(false);
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 rounded-xl text-left text-xs transition-all border ${
                      isActive
                        ? 'bg-[#007AFF] text-white border-[#007AFF] shadow-sm'
                        : 'bg-white/80 hover:bg-white text-[#1D1D1F] border-black/5'
                    }`}
                  >
                    <span className="font-bold">{c.shortName}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : c.hasMetro
                          ? 'bg-[#007AFF]/10 text-[#0062CC]'
                          : 'bg-[#34C759]/12 text-[#1E7E34]'
                      }`}
                    >
                      {cnt}小区{c.hasMetro ? '·轨交' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Wishlist Counter Pill */}
      <button
        type="button"
        onClick={onOpenWishlist}
        className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 border border-[#F59E0B]/25 text-[11.5px] font-bold text-[#B45309] transition-colors"
      >
        <Star className="w-3.5 h-3.5 fill-[#F59E0B] text-[#F59E0B]" />
        <span>心愿单 {favoriteCount}</span>
      </button>

      {/* 40 Datasets Inventory Pill */}
      <button
        type="button"
        onClick={onOpenDatasetCatalog}
        className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/80 hover:bg-white border border-black/5 text-[11.5px] font-bold text-[#1D1D1F] transition-colors"
      >
        <Database className="w-3.5 h-3.5 text-[#34C759]" />
        <span>{datasetCount || 40}套数据</span>
      </button>

      {/* Native MCP Service Entry */}
      <button
        type="button"
        onClick={onOpenMcpModal}
        className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/80 hover:bg-white border border-black/5 text-[11.5px] font-bold text-[#1D1D1F] transition-colors"
      >
        <Cpu className="w-3.5 h-3.5 text-[#007AFF]" />
        <span>MCP服务</span>
      </button>

      {/* Global Search across all 90 counties, 1599 compounds & 401 malls */}
      <div className="relative">
        <button
          type="button"
          aria-label="全局搜索"
          onClick={() => {
            setSearchOpen((v) => !v);
            setCityMenuOpen(false);
          }}
          className="p-2 rounded-full hover:bg-black/5 text-[#3A3A3C] transition-colors"
        >
          <Search className="w-4 h-4" />
        </button>

        {searchOpen && (
          <div className="absolute right-0 top-11 w-[340px] rounded-2xl apple-glass p-3 shadow-2xl z-40">
            <div className="flex items-center gap-2 bg-[#767680]/10 rounded-xl px-3 py-2">
              <Search className="w-3.5 h-3.5 text-[#6E6E73] shrink-0" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜全省区县（桐庐/鄞州）或 1599 小区、商场…"
                className="w-full bg-transparent text-xs text-[#1D1D1F] placeholder:text-[#6E6E73] outline-none"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="text-[#6E6E73]">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {query.trim() && (
              <div className="mt-2 max-h-72 overflow-y-auto apple-scroll space-y-1">
                {searchResults.counties.map((co) => (
                  <button
                    key={co.adcode}
                    type="button"
                    onClick={() => {
                      onSelectCounty(co.adcode, true);
                      setSearchOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[#007AFF]/10 text-left text-xs"
                  >
                    <div>
                      <div className="font-bold text-[#1D1D1F]">
                        {co.cityName.replace('市', '')} · {co.name}
                      </div>
                      <div className="text-[10.5px] text-[#6E6E73]">
                        {co.metrics.noiseDb} dB · 高铁至杭 {co.hsr.toHangzhouMin} min
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[#248A3D] bg-[#34C759]/15 px-2 py-0.5 rounded-full">
                      进区选房
                    </span>
                  </button>
                ))}
                {searchResults.compounds.map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    onClick={() => {
                      onSelectCompound(cp);
                      setSearchOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[#FF9500]/10 text-left text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#1D1D1F] truncate">
                        {cityNameByCode[cp.cityCode]} · {cp.name}
                      </div>
                      <div className="text-[10.5px] text-[#6E6E73] truncate">
                        {cp.county} · 餐饮{cp.diningCount18} · {cp.nearestMallName} {cp.nearestMallKm}km
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[#B86500] bg-[#FF9500]/15 px-2 py-0.5 rounded-full shrink-0 ml-1">
                      ¥{cp.estRent}
                    </span>
                  </button>
                ))}
                {searchResults.malls.map((ml, i) => (
                  <button
                    key={`${ml.name}_${i}`}
                    type="button"
                    onClick={() => {
                      const nearComp = compounds
                        .filter((c) => c.cityCode === ml.cityCode)
                        .sort((a, b) => Math.hypot(a.lon - ml.lon, a.lat - ml.lat) - Math.hypot(b.lon - ml.lon, b.lat - ml.lat))[0];
                      if (nearComp) onSelectCompound(nearComp);
                      setSearchOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[#AF52DE]/10 text-left text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#1D1D1F] truncate">🛍️ {ml.name}</div>
                      <div className="text-[10.5px] text-[#6E6E73]">
                        {cityNameByCode[ml.cityCode]} · 定位商圈周边最近房源
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[#6B21A8] bg-[#AF52DE]/12 px-2 py-0.5 rounded-full">
                      商圈
                    </span>
                  </button>
                ))}
                {searchResults.counties.length === 0 &&
                  searchResults.compounds.length === 0 &&
                  searchResults.malls.length === 0 && (
                    <div className="text-center py-4 text-xs text-[#6E6E73]">未找到匹配的区县、小区或商场</div>
                  )}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};

#!/usr/bin/env python3
"""
工作台「数据表盘」真实行情抓取与 5 分钟缓存模块（零第三方依赖）

负责抓取并缓存三大宏观金融指标：
1. 汇率：中日（CNY/JPY）、中美（CNY/USD）、美日（USD/JPY）
2. 美联储今日十年期国债基准利率：盘中实时 10Y 美债收益率（^TNX）+ 美联储 FRED 官方 DGS10（兜底美国财政部官方曲线）
3. 今日黄金价格：国际美元金价（USD/盎司）与人民币金价（CNY/克，附上海金参考）
4. 布伦特原油价格（USD/桶）：最新价，以及最近 1 天 / 7 天 / 30 天的涨跌与价格走势
5. Nasdaq 科技七姐妹股价：最新价，以及最近 1 天 / 7 天 / 30 天的涨跌与走势

所有数据严格来自公开权威数据源，采用多源容错回退；严禁编造虚假数据。
"""

import concurrent.futures
import csv
import datetime
import io
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

TROY_OUNCE_GRAMS = 31.1034768
REFRESH_INTERVAL_SECONDS = 300  # 每 5 分钟自动更新一次
HTTP_TIMEOUT = 12
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_CACHE_LOCK = threading.Lock()
_FETCH_LOCK = threading.Lock()
_cached_snapshot = None
_cache_file_path = ""


def init_market_cache(cache_file_path):
    """初始化磁盘缓存路径并尝试加载上次保存的行情快照。"""
    global _cache_file_path, _cached_snapshot
    with _CACHE_LOCK:
        _cache_file_path = cache_file_path
        if cache_file_path and os.path.isfile(cache_file_path):
            try:
                with open(cache_file_path, "r", encoding="utf-8") as fh:
                    data = json.load(fh)
                if isinstance(data, dict) and data.get("updatedAt"):
                    _cached_snapshot = data
            except Exception:
                pass


def _save_cache_file(snapshot):
    if not _cache_file_path:
        return
    try:
        os.makedirs(os.path.dirname(_cache_file_path), exist_ok=True)
        tmp = f"{_cache_file_path}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(snapshot, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, _cache_file_path)
    except OSError:
        pass


def _http_get_text(url, headers=None, encoding="utf-8", timeout=HTTP_TIMEOUT):
    req_headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        return raw.decode(encoding, errors="replace")


def _http_get_json(url, headers=None, timeout=HTTP_TIMEOUT):
    text = _http_get_text(url, headers=headers, encoding="utf-8", timeout=timeout)
    return json.loads(text)


def _safe_float(val):
    try:
        num = float(val)
        if num == num and num not in (float("inf"), float("-inf")):
            return num
    except (TypeError, ValueError):
        pass
    return None


def _format_unix_local(ts_sec):
    try:
        t = float(ts_sec)
        if t <= 0:
            return ""
        return datetime.datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M:%S")
    except (TypeError, ValueError, OSError):
        return ""


def _fetch_yahoo_quote(symbol, range_str="5d"):
    """读取 Yahoo Finance v8 Chart 公共行情（免 Key，含现价、昨收与报价时间戳）。"""
    encoded = urllib.parse.quote(symbol, safe="")
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{encoded}?interval=5m&range={range_str}"
    data = _http_get_json(url, headers={"Accept": "application/json"})
    result_list = ((data or {}).get("chart") or {}).get("result") or []
    if not result_list or not isinstance(result_list[0], dict):
        raise ValueError(f"Yahoo Finance 未返回 {symbol} 数据")
    item = result_list[0]
    meta = item.get("meta") or {}
    price = _safe_float(meta.get("regularMarketPrice"))
    if price is None:
        # 从收盘序列中取最后一个有效值兜底
        closes = (((item.get("indicators") or {}).get("quote") or [{}])[0].get("close")) or []
        valid_closes = [_safe_float(v) for v in closes if _safe_float(v) is not None]
        if valid_closes:
            price = valid_closes[-1]
    if price is None or price <= 0:
        raise ValueError(f"Yahoo Finance {symbol} 价格无效")
    prev_close = _safe_float(meta.get("chartPreviousClose"))
    if prev_close is None or prev_close <= 0:
        prev_close = _safe_float(meta.get("previousClose"))
    market_time = _safe_float(meta.get("regularMarketTime")) or 0
    return {
        "price": price,
        "prevClose": prev_close,
        "marketTime": int(market_time) if market_time else 0,
        "quoteTime": _format_unix_local(market_time) if market_time else "",
    }


def _parse_sina_hq_lines(text):
    """解析新浪财经 var hq_str_xxx="..."; 返回 {code: [fields]}。"""
    out = {}
    for match in re.finditer(r'var\s+hq_str_([A-Za-z0-9_]+)\s*=\s*"([^"]*)"', text):
        code = match.group(1)
        body = match.group(2).strip()
        if body:
            out[code] = body.split(",")
    return out


# -------------------- 1. 汇率抓取（CNY / USD / JPY） --------------------


def fetch_fx_data():
    errors = []

    # 源 1：Yahoo Finance 盘中实时汇率（5 分钟级，含昨收与涨跌）
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            f_uc = pool.submit(_fetch_yahoo_quote, "USDCNY=X", "1d")
            f_uj = pool.submit(_fetch_yahoo_quote, "USDJPY=X", "1d")
            f_cj = pool.submit(_fetch_yahoo_quote, "CNYJPY=X", "1d")
            q_uc = f_uc.result()
            q_uj = f_uj.result()
            try:
                q_cj = f_cj.result()
            except Exception:
                q_cj = None

        usd_to_cny = q_uc["price"]
        usd_to_jpy = q_uj["price"]
        if not (4.0 < usd_to_cny < 12.0 and 60.0 < usd_to_jpy < 300.0):
            raise ValueError("汇率数值超出合理区间")

        cny_to_jpy = q_cj["price"] if (q_cj and 10.0 < q_cj["price"] < 50.0) else (usd_to_jpy / usd_to_cny)
        prev_uc = q_uc.get("prevClose")
        prev_uj = q_uj.get("prevClose")
        prev_cj = (
            q_cj.get("prevClose")
            if (q_cj and q_cj.get("prevClose") and 10.0 < q_cj["prevClose"] < 50.0)
            else ((prev_uj / prev_uc) if (prev_uc and prev_uj) else None)
        )
        ts_max = max(q_uc.get("marketTime") or 0, q_uj.get("marketTime") or 0)
        return {
            "ok": True,
            "usdToCny": round(usd_to_cny, 6),
            "usdToJpy": round(usd_to_jpy, 6),
            "cnyToJpy": round(cny_to_jpy, 6),
            "prevUsdToCny": round(prev_uc, 6) if prev_uc else None,
            "prevUsdToJpy": round(prev_uj, 6) if prev_uj else None,
            "prevCnyToJpy": round(prev_cj, 6) if prev_cj else None,
            "source": "Yahoo Finance 实时外汇",
            "quoteTime": _format_unix_local(ts_max) if ts_max else "",
            "isRealtime": True,
        }
    except Exception as exc:
        errors.append(f"Yahoo FX: {exc}")

    # 源 2：新浪财经实时外汇（国内/亚洲网络直连极快）
    try:
        raw = _http_get_text(
            "https://hq.sinajs.cn/list=fx_susdcny,fx_susdjpy,fx_scnyjpy",
            headers={"Referer": "https://finance.sina.com.cn"},
            encoding="gbk",
        )
        parsed = _parse_sina_hq_lines(raw)

        def _extract_sina_fx(fields, low, high):
            if not fields or len(fields) < 9:
                return None, None, ""
            # 新浪外汇格式：0=时间, 1=最新/买价, 2=卖价, 3=昨收, 5=开盘, 6=最高, 7=最低, 8=最新价, 17=日期
            price = _safe_float(fields[8]) or _safe_float(fields[1])
            prev = _safe_float(fields[3])
            if price is None or not (low < price < high):
                price = _safe_float(fields[1])
            if price is None or not (low < price < high):
                return None, None, ""
            if prev is not None and not (low < prev < high):
                prev = None
            dt_str = f"{fields[17]} {fields[0]}".strip() if len(fields) > 17 else fields[0]
            return price, prev, dt_str

        uc, prev_uc, dt_uc = _extract_sina_fx(parsed.get("fx_susdcny"), 4.0, 12.0)
        uj, prev_uj, dt_uj = _extract_sina_fx(parsed.get("fx_susdjpy"), 60.0, 300.0)
        cj, prev_cj, _ = _extract_sina_fx(parsed.get("fx_scnyjpy"), 10.0, 50.0)
        if uc and uj:
            if not cj:
                cj = uj / uc
            if not prev_cj and prev_uc and prev_uj:
                prev_cj = prev_uj / prev_uc
            return {
                "ok": True,
                "usdToCny": round(uc, 6),
                "usdToJpy": round(uj, 6),
                "cnyToJpy": round(cj, 6),
                "prevUsdToCny": round(prev_uc, 6) if prev_uc else None,
                "prevUsdToJpy": round(prev_uj, 6) if prev_uj else None,
                "prevCnyToJpy": round(prev_cj, 6) if prev_cj else None,
                "source": "新浪财经实时外汇",
                "quoteTime": dt_uc or dt_uj,
                "isRealtime": True,
            }
        raise ValueError("新浪财经外汇返回字段不完整")
    except Exception as exc:
        errors.append(f"Sina FX: {exc}")

    # 源 3：ExchangeRate-API Open Access（免 Key 高可用 JSON）
    try:
        data = _http_get_json("https://open.er-api.com/v6/latest/USD")
        rates = (data or {}).get("rates") or {}
        uc = _safe_float(rates.get("CNY"))
        uj = _safe_float(rates.get("JPY"))
        if uc and uj and 4.0 < uc < 12.0 and 60.0 < uj < 300.0:
            return {
                "ok": True,
                "usdToCny": round(uc, 6),
                "usdToJpy": round(uj, 6),
                "cnyToJpy": round(uj / uc, 6),
                "prevUsdToCny": None,
                "prevUsdToJpy": None,
                "prevCnyToJpy": None,
                "source": "ExchangeRate-API 基准汇率",
                "quoteTime": _format_unix_local(data.get("time_last_update_unix")),
                "isRealtime": False,
            }
        raise ValueError("ExchangeRate-API 缺少 CNY/JPY")
    except Exception as exc:
        errors.append(f"ER-API: {exc}")

    # 源 4：Frankfurter（欧洲央行官方参考汇率）
    try:
        data = _http_get_json("https://api.frankfurter.app/latest?from=USD&to=CNY,JPY")
        rates = (data or {}).get("rates") or {}
        uc = _safe_float(rates.get("CNY"))
        uj = _safe_float(rates.get("JPY"))
        if uc and uj and 4.0 < uc < 12.0 and 60.0 < uj < 300.0:
            return {
                "ok": True,
                "usdToCny": round(uc, 6),
                "usdToJpy": round(uj, 6),
                "cnyToJpy": round(uj / uc, 6),
                "prevUsdToCny": None,
                "prevUsdToJpy": None,
                "prevCnyToJpy": None,
                "source": "Frankfurter (ECB 参考汇率)",
                "quoteTime": str(data.get("date") or ""),
                "isRealtime": False,
            }
        raise ValueError("Frankfurter 缺少 CNY/JPY")
    except Exception as exc:
        errors.append(f"Frankfurter: {exc}")

    return {"ok": False, "error": "汇率数据源均暂不可达：" + " | ".join(errors)}


# -------------------- 2. 美联储十年期国债基准利率（US 10Y） --------------------


def _fetch_fred_dgs10():
    """直接读取圣路易斯联储 FRED 官方 DGS10（10-Year Treasury Constant Maturity）CSV。"""
    url = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10"
    text = _http_get_text(url, timeout=14)
    rows = []
    reader = csv.reader(io.StringIO(text))
    for row in reader:
        if len(row) < 2:
            continue
        date_str = row[0].strip()
        val = _safe_float(row[1].strip())
        if val is not None and 0.0 < val < 20.0 and re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
            rows.append((date_str, val))
    if not rows:
        raise ValueError("FRED DGS10 未解析到有效观测值")
    latest_date, latest_val = rows[-1]
    prev_val = rows[-2][1] if len(rows) >= 2 else None
    prev_date = rows[-2][0] if len(rows) >= 2 else ""
    return {
        "yieldPct": round(latest_val, 3),
        "prevYieldPct": round(prev_val, 3) if prev_val is not None else None,
        "observationDate": latest_date,
        "prevDate": prev_date,
        "source": "美联储 FRED 官方 (DGS10)",
    }


def _fetch_us_treasury_10y():
    """兜底读取美国财政部官方每日国债收益率曲线 CSV。"""
    year = datetime.date.today().year
    for target_year in (year, year - 1):
        url = (
            f"https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
            f"daily-treasury-rates.csv/{target_year}/all"
            f"?type=daily_treasury_yield_curve&field_tdr_date_value={target_year}&page&_format=csv"
        )
        try:
            text = _http_get_text(url, timeout=14)
        except Exception:
            continue
        reader = csv.DictReader(io.StringIO(text))
        valid = []
        for row in reader:
            val = _safe_float((row.get("10 Yr") or "").strip())
            dt = (row.get("Date") or "").strip()
            if val is not None and 0.0 < val < 20.0 and dt:
                valid.append((dt, val))
        if valid:
            # 美国财政部 CSV 通常最新日期在第一行
            latest_dt, latest_val = valid[0]
            prev_val = valid[1][1] if len(valid) >= 2 else None
            return {
                "yieldPct": round(latest_val, 3),
                "prevYieldPct": round(prev_val, 3) if prev_val is not None else None,
                "observationDate": latest_dt,
                "source": "美国财政部官方每日收益率曲线 (10 Yr)",
            }
    raise ValueError("美国财政部官方曲线未获取到有效 10 Yr 利率")


def fetch_us10y_data():
    errors = []
    live_quote = None
    fred_quote = None

    # 并行拉取 Yahoo 实时 ^TNX（5 分钟级盘中）与 美联储 FRED 官方 DGS10（权威日基准）
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f_live = pool.submit(_fetch_yahoo_quote, "^TNX", "5d")
        f_fred = pool.submit(_fetch_fred_dgs10)
        try:
            q = f_live.result()
            if 0.0 < q["price"] < 20.0:
                live_quote = q
        except Exception as exc:
            errors.append(f"Yahoo ^TNX: {exc}")
        try:
            fred_quote = f_fred.result()
        except Exception as exc:
            errors.append(f"FRED DGS10: {exc}")

    if live_quote:
        cur_pct = round(live_quote["price"], 3)
        prev_pct = round(live_quote["prevClose"], 3) if live_quote.get("prevClose") else (
            fred_quote["yieldPct"] if fred_quote else None
        )
        change_bp = round((cur_pct - prev_pct) * 100.0, 2) if prev_pct is not None else None
        return {
            "ok": True,
            "yieldPct": cur_pct,
            "prevYieldPct": prev_pct,
            "changeBp": change_bp,
            "source": "美国 10 年期国债实时收益率 (^TNX)",
            "quoteTime": live_quote.get("quoteTime") or "",
            "isRealtime": True,
            "fedBenchmark": fred_quote,
        }

    if fred_quote:
        cur_pct = fred_quote["yieldPct"]
        prev_pct = fred_quote.get("prevYieldPct")
        change_bp = round((cur_pct - prev_pct) * 100.0, 2) if prev_pct is not None else None
        return {
            "ok": True,
            "yieldPct": cur_pct,
            "prevYieldPct": prev_pct,
            "changeBp": change_bp,
            "source": fred_quote["source"],
            "quoteTime": fred_quote.get("observationDate") or "",
            "isRealtime": False,
            "fedBenchmark": fred_quote,
        }

    # 源 3：美国财政部官方每日曲线兜底
    try:
        tr = _fetch_us_treasury_10y()
        cur_pct = tr["yieldPct"]
        prev_pct = tr.get("prevYieldPct")
        change_bp = round((cur_pct - prev_pct) * 100.0, 2) if prev_pct is not None else None
        return {
            "ok": True,
            "yieldPct": cur_pct,
            "prevYieldPct": prev_pct,
            "changeBp": change_bp,
            "source": tr["source"],
            "quoteTime": tr.get("observationDate") or "",
            "isRealtime": False,
            "fedBenchmark": tr,
        }
    except Exception as exc:
        errors.append(f"US Treasury: {exc}")

    return {"ok": False, "error": "十年期美债利率数据源均暂不可达：" + " | ".join(errors)}


# -------------------- 2.5 美联储联邦基金利率（Federal Funds Rate / EFFR） --------------------


def _fetch_fred_series_latest(series_id):
    """读取圣路易斯联储 FRED 公开 CSV 序列最新两期有效值。"""
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={urllib.parse.quote(series_id, safe='')}"
    text = _http_get_text(url, timeout=14)
    rows = []
    reader = csv.reader(io.StringIO(text))
    for row in reader:
        if len(row) < 2:
            continue
        date_str = row[0].strip()
        val = _safe_float(row[1].strip())
        if val is not None and 0.0 <= val < 25.0 and re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
            rows.append((date_str, val))
    if not rows:
        raise ValueError(f"FRED {series_id} 未解析到有效观测值")
    latest_date, latest_val = rows[-1]
    prev_val = rows[-2][1] if len(rows) >= 2 else None
    return {"date": latest_date, "value": round(latest_val, 3), "prev": round(prev_val, 3) if prev_val is not None else None}


def _fetch_nyfed_effr():
    """读取纽约联储官方 Markets API 最新两期 EFFR（含有效联邦基金利率与目标区间上下限）。"""
    url = "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/2.json"
    data = _http_get_json(url, headers={"Accept": "application/json"}, timeout=12)
    rates = (data or {}).get("refRates") or []
    if not rates or not isinstance(rates[0], dict):
        raise ValueError("纽约联储 API 未返回 EFFR 记录")
    cur = rates[0]
    prev = rates[1] if len(rates) >= 2 and isinstance(rates[1], dict) else {}
    effr = _safe_float(cur.get("percentRate"))
    target_low = _safe_float(cur.get("targetRateFrom"))
    target_high = _safe_float(cur.get("targetRateTo"))
    prev_effr = _safe_float(prev.get("percentRate"))
    vol_bn = _safe_float(cur.get("volumeInBillions"))
    if effr is None and target_low is None and target_high is None:
        raise ValueError("纽约联储 EFFR 字段均为空")
    return {
        "effectiveRate": round(effr, 2) if effr is not None else None,
        "prevEffectiveRate": round(prev_effr, 2) if prev_effr is not None else None,
        "targetLow": round(target_low, 2) if target_low is not None else None,
        "targetHigh": round(target_high, 2) if target_high is not None else None,
        "volumeInBillions": round(vol_bn, 1) if vol_bn is not None else None,
        "effectiveDate": str(cur.get("effectiveDate") or ""),
        "source": "纽约联储官方 (NY Fed EFFR)",
    }


def fetch_fed_funds_data():
    """抓取美联储联邦基金利率（目标区间 + 有效联邦基金利率 EFFR），优先纽约联储官方 API，兜底 FRED。"""
    errors = []

    # 源 1：纽约联储官方 Markets API（一次返回目标区间 + EFFR + 成交规模）
    try:
        ny = _fetch_nyfed_effr()
        effr = ny.get("effectiveRate")
        prev_effr = ny.get("prevEffectiveRate")
        t_low = ny.get("targetLow")
        t_high = ny.get("targetHigh")
        change_bp = round((effr - prev_effr) * 100.0, 2) if (effr is not None and prev_effr is not None) else None
        target_range = f"{t_low:.2f}% - {t_high:.2f}%" if (t_low is not None and t_high is not None) else ""
        return {
            "ok": True,
            "targetLow": t_low,
            "targetHigh": t_high,
            "targetRangeText": target_range,
            "effectiveRate": effr,
            "prevEffectiveRate": prev_effr,
            "changeBp": change_bp,
            "volumeInBillions": ny.get("volumeInBillions"),
            "effectiveDate": ny.get("effectiveDate") or "",
            "source": ny["source"],
        }
    except Exception as exc:
        errors.append(f"NY Fed EFFR: {exc}")

    # 源 2：圣路易斯联储 FRED 官方序列（并行拉取 DFEDTARL / DFEDTARU / DFF）
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            f_low = pool.submit(_fetch_fred_series_latest, "DFEDTARL")
            f_high = pool.submit(_fetch_fred_series_latest, "DFEDTARU")
            f_dff = pool.submit(_fetch_fred_series_latest, "DFF")
            low_res = None
            high_res = None
            dff_res = None
            try:
                low_res = f_low.result()
            except Exception as e:
                errors.append(f"FRED DFEDTARL: {e}")
            try:
                high_res = f_high.result()
            except Exception as e:
                errors.append(f"FRED DFEDTARU: {e}")
            try:
                dff_res = f_dff.result()
            except Exception as e:
                errors.append(f"FRED DFF: {e}")

        t_low = round(low_res["value"], 2) if low_res else None
        t_high = round(high_res["value"], 2) if high_res else None
        effr = round(dff_res["value"], 2) if dff_res else None
        prev_effr = round(dff_res["prev"], 2) if (dff_res and dff_res.get("prev") is not None) else None
        if effr is None and (t_low is None or t_high is None):
            raise ValueError("FRED 未返回有效联邦基金利率")

        change_bp = round((effr - prev_effr) * 100.0, 2) if (effr is not None and prev_effr is not None) else None
        target_range = f"{t_low:.2f}% - {t_high:.2f}%" if (t_low is not None and t_high is not None) else ""
        obs_date = (dff_res or high_res or low_res or {}).get("date") or ""
        return {
            "ok": True,
            "targetLow": t_low,
            "targetHigh": t_high,
            "targetRangeText": target_range,
            "effectiveRate": effr,
            "prevEffectiveRate": prev_effr,
            "changeBp": change_bp,
            "volumeInBillions": None,
            "effectiveDate": obs_date,
            "source": "美联储 FRED 官方 (DFEDTAR / DFF)",
        }
    except Exception as exc:
        errors.append(f"FRED FedFunds: {exc}")

    return {"ok": False, "error": "联邦基金利率数据源均暂不可达：" + " | ".join(errors)}


# -------------------- 3. 今日黄金价格（USD/盎司 & CNY/克） --------------------


def _fetch_shanghai_gold_sina():
    """顺手尝试获取新浪财经上海黄金交易所 Au(T+D) 与伦敦金现货作为国内参考。"""
    raw = _http_get_text(
        "https://hq.sinajs.cn/list=hf_XAU,gds_AUTD",
        headers={"Referer": "https://finance.sina.com.cn"},
        encoding="gbk",
        timeout=8,
    )
    parsed = _parse_sina_hq_lines(raw)
    result = {}

    xau_fields = parsed.get("hf_XAU")
    if xau_fields and len(xau_fields) >= 8:
        price = _safe_float(xau_fields[0])
        prev = _safe_float(xau_fields[7])
        if price and 1000.0 < price < 10000.0:
            dt_str = f"{xau_fields[12]} {xau_fields[6]}".strip() if len(xau_fields) > 12 else (xau_fields[6] if len(xau_fields) > 6 else "")
            result["spotUsdPerOz"] = price
            result["spotPrevUsdPerOz"] = prev if (prev and 1000.0 < prev < 10000.0) else None
            result["spotQuoteTime"] = dt_str

    autd_fields = parsed.get("gds_AUTD")
    if autd_fields and len(autd_fields) >= 8:
        cny_g = _safe_float(autd_fields[0])
        prev_cny_g = _safe_float(autd_fields[7])
        if cny_g and 200.0 < cny_g < 3000.0:
            result["sgeCnyPerGram"] = round(cny_g, 2)
            result["sgePrevCnyPerGram"] = round(prev_cny_g, 2) if (prev_cny_g and 200.0 < prev_cny_g < 3000.0) else None
    return result


def fetch_gold_data(usd_to_cny=None):
    errors = []
    usd_per_oz = None
    prev_usd_per_oz = None
    cny_per_oz_direct = None
    source = ""
    quote_time = ""
    is_realtime = True
    sge_cny_per_gram = None
    sge_prev_cny_per_gram = None

    # 尝试顺手拉新浪上海金 Au(T+D) 与伦敦金（失败不影响主流程）
    sina_info = {}
    try:
        sina_info = _fetch_shanghai_gold_sina()
        sge_cny_per_gram = sina_info.get("sgeCnyPerGram")
        sge_prev_cny_per_gram = sina_info.get("sgePrevCnyPerGram")
    except Exception as exc:
        errors.append(f"Sina Gold: {exc}")

    # 源 1：GoldPrice.org 实时现货金（直接提供 USD/盎司 与 涨跌幅）
    try:
        gp = _http_get_json("https://data-asg.goldprice.org/dbXRates/USD", timeout=10)
        items = (gp or {}).get("items") or []
        if items and isinstance(items[0], dict):
            item = items[0]
            px = _safe_float(item.get("xauPrice"))
            prev_px = _safe_float(item.get("xauClose"))
            if px and 1000.0 < px < 10000.0:
                usd_per_oz = px
                prev_usd_per_oz = prev_px if (prev_px and 1000.0 < prev_px < 10000.0) else None
                source = "GoldPrice 国际现货金 (XAU/USD)"
                quote_time = str(gp.get("date") or "")
    except Exception as exc:
        errors.append(f"GoldPrice USD: {exc}")

    # 源 2：Yahoo Finance COMEX 黄金期货 (GC=F)
    if usd_per_oz is None:
        try:
            q = _fetch_yahoo_quote("GC=F", "5d")
            if 1000.0 < q["price"] < 10000.0:
                usd_per_oz = q["price"]
                prev_usd_per_oz = q.get("prevClose")
                source = "COMEX 黄金实时行情 (GC=F)"
                quote_time = q.get("quoteTime") or ""
        except Exception as exc:
            errors.append(f"Yahoo GC=F: {exc}")

    # 源 3：新浪财经伦敦现货金 (hf_XAU)
    if usd_per_oz is None and sina_info.get("spotUsdPerOz"):
        usd_per_oz = sina_info["spotUsdPerOz"]
        prev_usd_per_oz = sina_info.get("spotPrevUsdPerOz")
        source = "新浪财经国际现货金 (伦敦金)"
        quote_time = sina_info.get("spotQuoteTime") or ""

    # 源 4：Gold-API 免费公共接口
    if usd_per_oz is None:
        try:
            ga = _http_get_json("https://api.gold-api.com/price/XAU", timeout=10)
            px = _safe_float((ga or {}).get("price"))
            if px and 1000.0 < px < 10000.0:
                usd_per_oz = px
                source = "Gold-API 国际现货金 (XAU/USD)"
                quote_time = str(ga.get("updatedAt") or "")
        except Exception as exc:
            errors.append(f"Gold-API: {exc}")

    if usd_per_oz is None and sge_cny_per_gram is None:
        return {"ok": False, "error": "黄金行情数据源均暂不可达：" + " | ".join(errors)}

    # 计算人民币金价（元/克 & 元/盎司）
    cny_per_gram = None
    cny_per_oz = None
    cny_basis = ""
    if usd_per_oz is not None and usd_to_cny and usd_to_cny > 0:
        cny_per_oz = round(usd_per_oz * usd_to_cny, 2)
        cny_per_gram = round(cny_per_oz / TROY_OUNCE_GRAMS, 2)
        cny_basis = "按国际金价与实时美元/人民币汇率折算"
    else:
        # 若汇率暂缺，尝试直取 GoldPrice CNY 接口
        try:
            gp_cny = _http_get_json("https://data-asg.goldprice.org/dbXRates/CNY", timeout=10)
            items = (gp_cny or {}).get("items") or []
            if items and isinstance(items[0], dict):
                cny_per_oz_direct = _safe_float(items[0].get("xauPrice"))
                if cny_per_oz_direct and cny_per_oz_direct > 5000:
                    cny_per_oz = round(cny_per_oz_direct, 2)
                    cny_per_gram = round(cny_per_oz_direct / TROY_OUNCE_GRAMS, 2)
                    cny_basis = "GoldPrice 人民币现货金价"
        except Exception:
            pass

    if cny_per_gram is None and sge_cny_per_gram is not None:
        cny_per_gram = sge_cny_per_gram
        cny_per_oz = round(sge_cny_per_gram * TROY_OUNCE_GRAMS, 2)
        cny_basis = "上海黄金交易所 Au(T+D) 实盘"

    change_usd = round(usd_per_oz - prev_usd_per_oz, 2) if (usd_per_oz is not None and prev_usd_per_oz) else None
    change_pct = (
        round((usd_per_oz - prev_usd_per_oz) / prev_usd_per_oz * 100.0, 2)
        if (usd_per_oz is not None and prev_usd_per_oz and prev_usd_per_oz > 0)
        else None
    )

    return {
        "ok": True,
        "usdPerOz": round(usd_per_oz, 2) if usd_per_oz is not None else None,
        "prevUsdPerOz": round(prev_usd_per_oz, 2) if prev_usd_per_oz is not None else None,
        "changeUsd": change_usd,
        "changePct": change_pct,
        "cnyPerGram": cny_per_gram,
        "cnyPerOz": cny_per_oz,
        "cnyBasis": cny_basis,
        "sgeCnyPerGram": sge_cny_per_gram,
        "sgePrevCnyPerGram": sge_prev_cny_per_gram,
        "usdToCnyUsed": round(usd_to_cny, 4) if usd_to_cny else None,
        "source": source or "上海黄金交易所 Au(T+D)",
        "quoteTime": quote_time,
        "isRealtime": is_realtime,
    }


# -------------------- Nasdaq 科技七姐妹 --------------------

MAG7_STOCKS = [
    ("AAPL", "苹果"),
    ("MSFT", "微软"),
    ("GOOGL", "谷歌"),
    ("AMZN", "亚马逊"),
    ("NVDA", "英伟达"),
    ("META", "Meta"),
    ("TSLA", "特斯拉"),
]
SPARK_MAX_POINTS = 48


def _fetch_yahoo_spark(symbols, range_str, interval):
    """一次取多只股票的价格序列（Yahoo Finance v7 spark，免 Key）。返回 {代码: {meta, points[(时间戳, 收盘价)]}}。"""
    url = (
        "https://query1.finance.yahoo.com/v7/finance/spark?symbols="
        + urllib.parse.quote(",".join(symbols), safe=",")
        + f"&range={range_str}&interval={interval}"
    )
    data = _http_get_json(url, headers={"Accept": "application/json"})
    out = {}
    for item in ((data or {}).get("spark") or {}).get("result") or []:
        responses = item.get("response") or []
        resp = responses[0] if responses and isinstance(responses[0], dict) else None
        if not resp:
            continue
        stamps = resp.get("timestamp") or []
        closes = (((resp.get("indicators") or {}).get("quote") or [{}])[0].get("close")) or []
        points = []
        for ts, close in zip(stamps, closes):
            val = _safe_float(close)
            if val is not None and val > 0:
                points.append((int(ts), val))
        out[item.get("symbol")] = {"meta": resp.get("meta") or {}, "points": points}
    return out


def _downsample(values, max_points=SPARK_MAX_POINTS):
    if len(values) <= max_points:
        return list(values)
    step = (len(values) - 1) / (max_points - 1)
    return [values[round(i * step)] for i in range(max_points)]


def _build_period(base, price, series):
    if base is None or base <= 0 or price is None:
        return None
    change = price - base
    return {
        "base": round(base, 4),
        "change": round(change, 4),
        "changePct": round(change / base * 100, 4),
        "series": [round(v, 4) for v in _downsample(series)],
    }


def _market_state(meta, now_sec):
    regular = ((meta or {}).get("currentTradingPeriod") or {}).get("regular") or {}
    start = _safe_float(regular.get("start"))
    end = _safe_float(regular.get("end"))
    if start and end and start <= now_sec < end:
        return "open"
    return "closed"


def fetch_nasdaq_data():
    """科技七姐妹：最新价；1 天和上一交易日收盘比（走势用当天 5 分钟价格），
    7 天 / 30 天和 N 个自然日前最近一个交易日的收盘比（走势用每日收盘价）。"""
    symbols = [sym for sym, _ in MAG7_STOCKS]
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_day = pool.submit(_fetch_yahoo_spark, symbols, "1d", "5m")
            f_hist = pool.submit(_fetch_yahoo_spark, symbols, "3mo", "1d")
            intraday = f_day.result()
            daily = f_hist.result()
    except Exception as exc:
        return {"ok": False, "error": f"Nasdaq 行情暂时无法获取：{exc}"}

    now_sec = time.time()
    stocks = []
    latest_ts = 0
    state = "closed"
    for sym, name_zh in MAG7_STOCKS:
        day = intraday.get(sym) or {}
        hist = daily.get(sym) or {}
        meta = day.get("meta") or hist.get("meta") or {}
        hist_points = hist.get("points") or []
        price = _safe_float(meta.get("regularMarketPrice"))
        if price is None and hist_points:
            price = hist_points[-1][1]
        if price is None or price <= 0:
            continue
        market_time = int(_safe_float(meta.get("regularMarketTime")) or 0)
        latest_ts = max(latest_ts, market_time)
        if _market_state(meta, now_sec) == "open":
            state = "open"

        periods = {}
        prev_close = _safe_float(meta.get("previousClose")) or _safe_float(meta.get("chartPreviousClose"))
        day_values = [val for _, val in (day.get("points") or [])]
        if prev_close:
            periods["1d"] = _build_period(prev_close, price, [prev_close] + day_values + [price])
        if hist_points:
            last_ts = hist_points[-1][0]
            for key, days in (("7d", 7), ("30d", 30)):
                cutoff = last_ts - days * 86400
                idx = None
                for k in range(len(hist_points) - 1, -1, -1):
                    if hist_points[k][0] <= cutoff:
                        idx = k
                        break
                if idx is None:
                    continue
                series = [val for _, val in hist_points[idx:]]
                series[-1] = price
                periods[key] = _build_period(hist_points[idx][1], price, series)

        stocks.append({
            "symbol": sym,
            "nameZh": name_zh,
            "name": meta.get("shortName") or meta.get("longName") or sym,
            "price": round(price, 4),
            "currency": meta.get("currency") or "USD",
            "quoteTime": _format_unix_local(market_time) if market_time else "",
            "periods": {k: v for k, v in periods.items() if v},
        })

    if not stocks:
        return {"ok": False, "error": "Nasdaq 行情暂时无法获取：数据源没有返回有效价格"}
    return {
        "ok": True,
        "stocks": stocks,
        "marketState": state,
        "source": "Yahoo Finance（纳斯达克）",
        "quoteTime": _format_unix_local(latest_ts) if latest_ts else "",
    }

# -------------------- 布伦特原油（ICE Brent 期货 BZ=F） --------------------

BRENT_SYMBOL = "BZ=F"
BRENT_CHART_MAX_POINTS = 120
# 每个区间用的行情粒度：1 天看 5 分钟线，7 天看小时线，30 天看日线（Yahoo 取数范围要比区间长，留出找基准价的余量）
BRENT_PERIOD_SPECS = (
    ("1d", "1d", "5m", 0),
    ("7d", "1mo", "60m", 7),
    ("30d", "3mo", "1d", 30),
)


def _fetch_yahoo_chart_points(symbol, range_str, interval):
    """Yahoo Finance v8 chart 的价格序列（spark 接口不通时的备用），返回和 _fetch_yahoo_spark 单项同样的结构。"""
    encoded = urllib.parse.quote(symbol, safe="")
    url = f"https://query2.finance.yahoo.com/v8/finance/chart/{encoded}?interval={interval}&range={range_str}"
    data = _http_get_json(url, headers={"Accept": "application/json"})
    result_list = ((data or {}).get("chart") or {}).get("result") or []
    if not result_list or not isinstance(result_list[0], dict):
        raise ValueError(f"Yahoo Finance 未返回 {symbol} 数据")
    item = result_list[0]
    stamps = item.get("timestamp") or []
    closes = (((item.get("indicators") or {}).get("quote") or [{}])[0].get("close")) or []
    points = []
    for ts, close in zip(stamps, closes):
        val = _safe_float(close)
        if val is not None and val > 0:
            points.append((int(ts), val))
    return {"meta": item.get("meta") or {}, "points": points}


def _fetch_brent_series(range_str, interval):
    """先用 spark 接口，拿不到再用 chart 接口；返回 (序列, 报错说明)。"""
    errors = []
    try:
        item = _fetch_yahoo_spark([BRENT_SYMBOL], range_str, interval).get(BRENT_SYMBOL)
        if item and item.get("points"):
            return item, ""
        errors.append("spark 无数据")
    except Exception as exc:
        errors.append(f"spark：{exc}")
    try:
        item = _fetch_yahoo_chart_points(BRENT_SYMBOL, range_str, interval)
        if item.get("points"):
            return item, ""
        errors.append("chart 无数据")
    except Exception as exc:
        errors.append(f"chart：{exc}")
    return None, "；".join(errors)


def _build_chart_period(base, price, points):
    """折线图用的区间数据：points 是 [(时间戳秒, 价格)]，最后一个点已是最新价。"""
    if base is None or base <= 0 or price is None or len(points) < 2:
        return None
    sampled = _downsample(points, BRENT_CHART_MAX_POINTS)
    if sampled[-1] != points[-1]:
        sampled[-1] = points[-1]
    values = [val for _, val in points]
    change = price - base
    return {
        "base": round(base, 4),
        "change": round(change, 4),
        "changePct": round(change / base * 100, 4),
        "high": round(max(values), 4),
        "low": round(min(values), 4),
        "points": [[int(ts), round(val, 4)] for ts, val in sampled],
    }


def _brent_period(key, days, item, price, market_time, prev_close):
    points = list(item.get("points") or [])
    if not points:
        return None
    if market_time and market_time > points[-1][0]:
        points.append((market_time, price))
    else:
        points[-1] = (points[-1][0], price)
    if key == "1d":
        # 和上一交易日收盘比，走势只看当前交易时段
        start = ((((item.get("meta") or {}).get("currentTradingPeriod") or {}).get("regular") or {}).get("start"))
        start = int(_safe_float(start) or 0)
        if start:
            today = [p for p in points if p[0] >= start]
            if len(today) >= 2:
                points = today
        return _build_chart_period(prev_close, price, points)
    # 7 天 / 30 天：和 N 个自然日前最近一个报价比，走势从那个点开始
    cutoff = points[-1][0] - days * 86400
    idx = None
    for k in range(len(points) - 1, -1, -1):
        if points[k][0] <= cutoff:
            idx = k
            break
    if idx is None:
        return None
    return _build_chart_period(points[idx][1], price, points[idx:])


def fetch_brent_data():
    """布伦特原油：最新价（USD/桶）；1 天和上一交易日收盘比，7 天 / 30 天和 N 天前的报价比，并给出对应区间的价格折线。"""
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(BRENT_PERIOD_SPECS)) as pool:
        futures = {key: pool.submit(_fetch_brent_series, rng, interval)
                   for key, rng, interval, _ in BRENT_PERIOD_SPECS}
        fetched = {key: fut.result() for key, fut in futures.items()}

    errors = [err for _, err in fetched.values() if err]
    items = {key: item for key, (item, _) in fetched.items() if item}
    if not items:
        return {"ok": False, "error": "布伦特原油行情暂时无法获取：" + " | ".join(errors)}

    # 最新价、昨收、报价时间以 1 天的数据为准，没有时用其它区间的
    meta = {}
    for key, _, _, _ in BRENT_PERIOD_SPECS:
        if key in items and _safe_float((items[key].get("meta") or {}).get("regularMarketPrice")):
            meta = items[key]["meta"]
            break
    price = _safe_float(meta.get("regularMarketPrice"))
    if price is None:
        latest = max((item["points"][-1] for item in items.values()), key=lambda p: p[0])
        price = latest[1]
    if price is None or price <= 0:
        return {"ok": False, "error": "布伦特原油行情暂时无法获取：数据源没有返回有效价格"}
    market_time = int(_safe_float(meta.get("regularMarketTime")) or 0)
    prev_close = _safe_float(meta.get("previousClose"))
    if prev_close is None and "1d" in items:
        prev_close = _safe_float((items["1d"].get("meta") or {}).get("chartPreviousClose"))

    periods = {}
    for key, _, _, days in BRENT_PERIOD_SPECS:
        if key in items:
            period = _brent_period(key, days, items[key], price, market_time, prev_close)
            if period:
                periods[key] = period

    return {
        "ok": True,
        "symbol": BRENT_SYMBOL,
        "name": "布伦特原油期货",
        "unit": "USD / 桶",
        "price": round(price, 4),
        "prevClose": round(prev_close, 4) if prev_close else None,
        "currency": meta.get("currency") or "USD",
        "marketState": _market_state(meta, time.time()),
        "periods": periods,
        "source": "Yahoo Finance（ICE 布伦特原油期货 BZ=F）",
        "quoteTime": _format_unix_local(market_time) if market_time else "",
    }


# -------------------- 聚合拉取 + 5 分钟缓存 --------------------


def _build_fresh_snapshot(previous_snapshot=None):
    prev = previous_snapshot if isinstance(previous_snapshot, dict) else {}
    now_ms = int(time.time() * 1000)
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # 并行抓取 FX、US10Y 与联邦基金利率（Gold 换算 RMB 价复用最新 FX 汇率）
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        f_fx = pool.submit(fetch_fx_data)
        f_us10y = pool.submit(fetch_us10y_data)
        f_fed = pool.submit(fetch_fed_funds_data)
        f_nasdaq = pool.submit(fetch_nasdaq_data)
        f_brent = pool.submit(fetch_brent_data)
        fx_res = f_fx.result()
        us10y_res = f_us10y.result()
        fed_res = f_fed.result()
        nasdaq_res = f_nasdaq.result()
        brent_res = f_brent.result()

    usd_to_cny = fx_res.get("usdToCny") if fx_res.get("ok") else ((prev.get("fx") or {}).get("usdToCny"))
    gold_res = fetch_gold_data(usd_to_cny=usd_to_cny)

    # 若单个板块临时拉取失败而上次缓存仍有较新数据（2 小时内），保留上次数据并标记 staleWarning
    def _merge_stale(new_section, key):
        if new_section.get("ok"):
            new_section["stale"] = False
            new_section["fetchedAt"] = now_ms
            return new_section
        old_section = prev.get(key)
        if isinstance(old_section, dict) and old_section.get("ok"):
            old_ts = int(old_section.get("fetchedAt") or prev.get("updatedAt") or 0)
            if old_ts and (now_ms - old_ts) < 2 * 3600 * 1000:
                merged = dict(old_section)
                merged["stale"] = True
                merged["staleError"] = new_section.get("error") or "本轮刷新暂未连通，暂显示上次缓存"
                return merged
        return new_section

    fx_final = _merge_stale(fx_res, "fx")
    us10y_final = _merge_stale(us10y_res, "us10y")
    fed_final = _merge_stale(fed_res, "fedFunds")
    gold_final = _merge_stale(gold_res, "gold")
    nasdaq_final = _merge_stale(nasdaq_res, "nasdaq")
    brent_final = _merge_stale(brent_res, "brent")

    any_ok = bool(
        fx_final.get("ok") or us10y_final.get("ok") or fed_final.get("ok")
        or gold_final.get("ok") or nasdaq_final.get("ok") or brent_final.get("ok")
    )
    return {
        "ok": True,
        "anyDataOk": any_ok,
        "updatedAt": now_ms,
        "updatedAtText": now_str,
        "refreshIntervalSec": REFRESH_INTERVAL_SECONDS,
        "nextRefreshAt": now_ms + REFRESH_INTERVAL_SECONDS * 1000,
        "fx": fx_final,
        "us10y": us10y_final,
        "fedFunds": fed_final,
        "gold": gold_final,
        "brent": brent_final,
        "nasdaq": nasdaq_final,
    }


def _cache_is_fresh(snapshot, now_ms):
    """缓存 5 分钟内有效；旧版本留下的快照缺少后来加的板块（七姐妹、布伦特原油）时视为过期，重新拉取。"""
    if not snapshot or not snapshot.get("anyDataOk"):
        return False
    if not isinstance(snapshot.get("nasdaq"), dict) or not isinstance(snapshot.get("brent"), dict):
        return False
    age_sec = (now_ms - int(snapshot.get("updatedAt") or 0)) / 1000.0
    return 0 <= age_sec < REFRESH_INTERVAL_SECONDS


def get_market_dashboard(force=False):
    """获取数据表盘快照；未过期且非强制刷新时直接命中 5 分钟缓存。"""
    global _cached_snapshot
    now_ms = int(time.time() * 1000)

    if not force:
        with _CACHE_LOCK:
            if _cache_is_fresh(_cached_snapshot, now_ms):
                return json.loads(json.dumps(_cached_snapshot))

    with _FETCH_LOCK:
        # 拿到刷新锁后再 double-check 一次缓存，防止并发请求重复打上游
        now_ms = int(time.time() * 1000)
        if not force:
            with _CACHE_LOCK:
                if _cache_is_fresh(_cached_snapshot, now_ms):
                    return json.loads(json.dumps(_cached_snapshot))
                prev_snap = json.loads(json.dumps(_cached_snapshot)) if _cached_snapshot else None
        else:
            with _CACHE_LOCK:
                prev_snap = json.loads(json.dumps(_cached_snapshot)) if _cached_snapshot else None

        fresh = _build_fresh_snapshot(previous_snapshot=prev_snap)
        with _CACHE_LOCK:
            _cached_snapshot = fresh
        _save_cache_file(fresh)
        return json.loads(json.dumps(fresh))


def market_daemon_loop():
    """后台每 5 分钟自动刷新一次行情数据，保持缓存常鲜。"""
    # 启动后稍等 2 秒，不阻塞 server.py 端口监听
    time.sleep(2)
    while True:
        try:
            snap = get_market_dashboard(force=False)
            fx_ok = "✓" if (snap.get("fx") or {}).get("ok") else "✕"
            us10y_ok = "✓" if (snap.get("us10y") or {}).get("ok") else "✕"
            fed_ok = "✓" if (snap.get("fedFunds") or {}).get("ok") else "✕"
            gold_ok = "✓" if (snap.get("gold") or {}).get("ok") else "✕"
            nasdaq_ok = "✓" if (snap.get("nasdaq") or {}).get("ok") else "✕"
            brent_ok = "✓" if (snap.get("brent") or {}).get("ok") else "✕"
            print(f"[数据表盘刷新] {snap.get('updatedAtText')} · 汇率:{fx_ok} · 美债10Y:{us10y_ok} · 联邦基金:{fed_ok} · 黄金:{gold_ok} · 布伦特:{brent_ok} · 七姐妹:{nasdaq_ok}")
        except Exception as exc:
            print(f"[数据表盘刷新异常] {exc}")
        time.sleep(REFRESH_INTERVAL_SECONDS)

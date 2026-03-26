// ==UserScript==
// @name         JKT48 Auto Purchase Assistant - Time Range Grouping
// @namespace    http://tampermonkey.net/
// @version      32.0
// @description  按时间范围分组会话，显示正确的时间，按Lane排序，OEXT 180k, OEXH 50k，搜索只显示匹配成员，保存最小化状态
// @author       You
// @match        https://jkt48.com/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @connect      jkt48.com
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // ==================== CONFIGURATION ====================
    const CONFIG = {
        defaultPaymentMethod: 'JKT48_POINT',
        autoAgreeTerms: true,
        panelPosition: 'right',
        saveSelections: true,
        allowSoldOutSelection: true,
        autoRefreshEnabled: true,
        refreshInterval: 30000,
        highlightChanges: true,
        autoApplyDelay: 2000,
        autoSubmitDelay: 3000,
        OEXT_FIXED_PRICE: 180000,
        OEXH_FIXED_PRICE: 50000
    };

    // Store data
    let selectedSessions = {};
    let currentSessions = [];
    let previousSessions = [];
    let userPoints = { jktPoint: 0, bonusPoint: 0 };
    let totalPrice = 0;
    let userProfile = null;
    let panelCreated = false;
    let autoRefreshTimer = null;
    let currentProductCode = '';
    let currentProductUrl = '';
    let isRefreshing = false;
    let lastRefreshTime = null;
    let searchQuery = '';
    let isProcessing = false;
    let isLoading = false;
    let expandedGroups = new Set();
    let isMinimized = false; // Track minimized state

    // Load saved minimized state
    const savedMinimizedState = GM_getValue('panelMinimized', false);
    isMinimized = savedMinimizedState;

    // Convert raw session number to display number (110 -> 1, 211 -> 2, 312 -> 3, etc.)
    function getDisplaySessionNumber(rawNumber) {
        if (!rawNumber) return '?';
        const numStr = rawNumber.toString();
        if (numStr.length >= 3) {
            const firstDigit = parseInt(numStr.charAt(0));
            if (!isNaN(firstDigit) && firstDigit >= 1 && firstDigit <= 9) {
                return firstDigit;
            }
        }
        return rawNumber;
    }

    // Check product type
    function getProductType() {
        if (currentProductCode && currentProductCode.startsWith('OEXT')) return 'OEXT';
        if (currentProductCode && currentProductCode.startsWith('OEXH')) return 'OEXH';
        return null;
    }

    // Get price for member based on product type
    function getMemberPrice(originalPrice) {
        const productType = getProductType();
        if (productType === 'OEXT') {
            return CONFIG.OEXT_FIXED_PRICE;
        }
        if (productType === 'OEXH') {
            return CONFIG.OEXH_FIXED_PRICE;
        }
        return originalPrice || 0;
    }

    // Extract lane number from member
    function extractLaneNumber(member) {
        if (member.laneNumber) return member.laneNumber;
        if (member.laneText) {
            const match = member.laneText.match(/\d+/);
            if (match) return parseInt(match[0]);
        }
        return 999;
    }

    // ==================== ADD STYLES ====================
    GM_addStyle(`
        .jkt48-auto-panel {
            position: fixed;
            top: 80px;
            right: 20px;
            width: 720px;
            background: white;
            border-radius: 20px;
            box-shadow: 0 20px 40px rgba(0,0,0,0.2);
            z-index: 10000;
            font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            max-height: calc(100vh - 100px);
            display: flex;
            flex-direction: column;
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            border: 1px solid rgba(226,5,20,0.2);
            overflow: hidden;
        }

        .jkt48-auto-panel.minimized {
            width: 56px !important;
            height: 56px !important;
            max-height: 56px !important;
            border-radius: 50% !important;
            cursor: pointer;
            background: linear-gradient(135deg, #e20514 0%, #ff3891 100%);
            box-shadow: 0 4px 12px rgba(226,5,20,0.3);
        }

        .jkt48-auto-panel.minimized:hover {
            transform: scale(1.05);
            box-shadow: 0 6px 16px rgba(226,5,20,0.4);
        }

        .jkt48-auto-panel.minimized .jkt48-panel-header {
            background: transparent;
            padding: 0;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 50%;
        }

        .jkt48-auto-panel.minimized .jkt48-panel-title {
            display: none;
        }

        .jkt48-auto-panel.minimized .jkt48-panel-toggle {
            width: 100%;
            height: 100%;
            background: transparent;
            font-size: 24px;
            font-weight: bold;
            border-radius: 50%;
            margin: 0;
            color: white;
        }

        .jkt48-auto-panel.minimized .jkt48-panel-content {
            display: none;
        }

        .jkt48-panel-header {
            background: linear-gradient(135deg, #e20514 0%, #ff3891 100%);
            color: white;
            padding: 14px 16px;
            cursor: pointer;
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-radius: 20px 20px 0 0;
            font-weight: bold;
            flex-shrink: 0;
        }

        .jkt48-panel-title {
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .jkt48-panel-toggle {
            background: rgba(255,255,255,0.2);
            border: none;
            color: white;
            cursor: pointer;
            width: 28px;
            height: 28px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 16px;
            font-weight: bold;
            transition: all 0.2s ease;
        }

        .jkt48-panel-toggle:hover {
            background: rgba(255,255,255,0.3);
            transform: scale(1.05);
        }

        .jkt48-panel-content {
            padding: 16px;
            overflow-y: auto;
            flex: 1;
        }

        .jkt48-input-section {
            margin-bottom: 16px;
            padding-bottom: 16px;
            border-bottom: 2px solid #f0f0f0;
        }
        .jkt48-input-label {
            font-size: 12px;
            font-weight: 600;
            color: #374151;
            margin-bottom: 6px;
            display: block;
        }
        .jkt48-input-field {
            width: 100%;
            padding: 10px 12px;
            border: 1px solid #d1d5db;
            border-radius: 10px;
            font-size: 12px;
            font-family: monospace;
            background: #f9fafb;
            box-sizing: border-box;
        }
        .jkt48-input-field:focus {
            outline: none;
            border-color: #e20514;
        }
        .jkt48-input-actions {
            display: flex;
            gap: 8px;
            margin-top: 8px;
        }
        .jkt48-input-btn {
            flex: 1;
            padding: 8px;
            background: #f3f4f6;
            border: none;
            border-radius: 8px;
            cursor: pointer;
            font-weight: 500;
            transition: all 0.2s;
        }
        .jkt48-input-btn:hover { background: #e5e7eb; }
        .jkt48-input-btn.primary { background: #e20514; color: white; }
        .jkt48-input-btn.primary:hover { background: #b80410; }
        .jkt48-input-btn.refresh { background: #10b981; color: white; }
        .jkt48-input-btn.refresh:hover { background: #059669; }

        .jkt48-points-section {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 12px;
            border-radius: 12px;
            margin-bottom: 16px;
        }
        .jkt48-points-values {
            display: flex;
            justify-content: space-between;
            font-weight: bold;
            margin: 8px 0;
            font-size: 14px;
        }
        .jkt48-points-values span { font-size: 18px; font-weight: 800; }
        .jkt48-refresh-points {
            background: rgba(255,255,255,0.2);
            border: none;
            color: white;
            cursor: pointer;
            padding: 6px;
            border-radius: 6px;
            width: 100%;
            margin-top: 8px;
            font-size: 11px;
        }
        .jkt48-user-info {
            background: rgba(255,255,255,0.15);
            padding: 8px;
            border-radius: 8px;
            margin-top: 8px;
            font-size: 11px;
        }

        .jkt48-total-section {
            background: #f8f9fa;
            border-radius: 12px;
            padding: 12px;
            margin-bottom: 16px;
            border: 2px solid #e5e7eb;
        }
        .jkt48-total-row { display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 13px; }
        .jkt48-total-row.total {
            font-weight: 800;
            color: #e20514;
            border-top: 2px solid #e5e7eb;
            padding-top: 8px;
            margin-top: 8px;
            font-size: 16px;
        }

        .jkt48-search-section {
            margin-bottom: 12px;
        }
        .jkt48-search-input {
            width: 100%;
            padding: 10px 12px;
            border: 1px solid #d1d5db;
            border-radius: 10px;
            font-size: 13px;
            background: white;
            box-sizing: border-box;
        }
        .jkt48-search-input:focus {
            outline: none;
            border-color: #e20514;
        }

        .jkt48-members-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 12px;
        }
        .jkt48-members-title {
            font-weight: 700;
            font-size: 14px;
            color: #1f2937;
        }
        .jkt48-member-count {
            font-size: 11px;
            background: #f3f4f6;
            padding: 2px 8px;
            border-radius: 12px;
            color: #6b7280;
        }

        .jkt48-sessions-list {
            max-height: 450px;
            overflow-y: auto;
            margin-bottom: 16px;
            border: 1px solid #e5e7eb;
            border-radius: 12px;
            background: #fafafa;
            position: relative;
            min-height: 200px;
        }

        .jkt48-session-group {
            border-bottom: 1px solid #e5e7eb;
        }
        .jkt48-session-group:last-child {
            border-bottom: none;
        }
        .jkt48-session-header {
            background: #f3f4f6;
            padding: 12px;
            font-weight: 700;
            font-size: 14px;
            color: #1f2937;
            border-bottom: 1px solid #e5e7eb;
            cursor: pointer;
            display: flex;
            justify-content: space-between;
            align-items: center;
            transition: background 0.2s;
        }
        .jkt48-session-header:hover {
            background: #e5e7eb;
        }
        .jkt48-session-header .collapse-icon {
            font-size: 12px;
        }

        .jkt48-session-items {
            display: block;
        }
        .jkt48-session-items.collapsed {
            display: none;
        }

        .jkt48-member-item {
            padding: 12px;
            border-bottom: 1px solid #f0f0f0;
            margin-left: 16px;
            transition: background 0.2s;
        }
        .jkt48-member-item:hover {
            background: white;
        }
        .jkt48-member-item:last-child {
            border-bottom: none;
        }

        .jkt48-member-info {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 8px;
            flex-wrap: wrap;
            gap: 8px;
        }
        .jkt48-member-name {
            font-weight: 600;
            font-size: 14px;
            color: #1f2937;
        }
        .jkt48-member-status {
            font-size: 10px;
            padding: 2px 8px;
            border-radius: 12px;
            font-weight: 500;
        }
        .jkt48-member-status.available { background: #d1fae5; color: #065f46; }
        .jkt48-member-status.low { background: #fed7aa; color: #92400e; }
        .jkt48-member-status.soldout { background: #fee2e2; color: #991b1b; }
        .jkt48-member-status.preselected { background: #dbeafe; color: #1e40af; }

        .jkt48-member-meta {
            font-size: 11px;
            color: #6b7280;
            margin: 6px 0;
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
        }
        .jkt48-member-lane-badge {
            background: #e5e7eb;
            padding: 2px 8px;
            border-radius: 12px;
        }
        .jkt48-member-quota {
            background: #f3f4f6;
            padding: 2px 8px;
            border-radius: 12px;
        }

        .jkt48-member-controls {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-top: 10px;
        }
        .jkt48-control-row {
            display: flex;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
        }
        .jkt48-control-label {
            font-size: 12px;
            min-width: 55px;
            color: #4b5563;
        }
        .jkt48-qty-input {
            flex: 1;
            padding: 8px 12px;
            border: 1px solid #ddd;
            border-radius: 8px;
            text-align: center;
            font-size: 13px;
            background: white;
            width: 80px;
        }
        .jkt48-qty-input:focus {
            outline: none;
            border-color: #e20514;
        }
        .jkt48-qty-input.preselected {
            border-color: #3b82f6;
            background: #eff6ff;
        }
        .jkt48-max-info {
            font-size: 11px;
            color: #6b7280;
            min-width: 70px;
        }
        .jkt48-price-info {
            font-size: 12px;
            font-weight: 600;
            color: #e20514;
            min-width: 80px;
            text-align: right;
        }
        .jkt48-warning-badge {
            font-size: 10px;
            color: #f59e0b;
            margin-left: 8px;
        }

        .jkt48-payment-section {
            margin: 16px 0;
            padding: 12px;
            background: #f8f9fa;
            border-radius: 12px;
        }
        .jkt48-payment-options {
            display: flex;
            gap: 16px;
            margin: 10px 0;
        }
        .jkt48-payment-options label {
            display: flex;
            align-items: center;
            gap: 6px;
            cursor: pointer;
            font-size: 13px;
        }

        .jkt48-action-buttons {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-top: 16px;
        }
        .jkt48-btn {
            width: 100%;
            padding: 12px;
            border: none;
            border-radius: 10px;
            font-weight: 600;
            cursor: pointer;
            text-align: center;
            font-size: 13px;
            transition: all 0.2s;
        }
        .jkt48-btn-primary { background: #e20514; color: white; }
        .jkt48-btn-secondary { background: #3b82f6; color: white; }
        .jkt48-btn-gray { background: #6b7280; color: white; }

        .jkt48-status {
            margin-top: 12px;
            padding: 8px;
            border-radius: 8px;
            font-size: 11px;
            text-align: center;
        }
        .jkt48-status.success { background: #d4edda; color: #155724; }
        .jkt48-status.error { background: #f8d7da; color: #721c24; }
        .jkt48-status.info { background: #d1ecf1; color: #0c5460; }

        .jkt48-badge {
            display: inline-block;
            background: #e20514;
            color: white;
            font-size: 10px;
            padding: 2px 6px;
            border-radius: 10px;
            margin-left: 8px;
        }
        .jkt48-product-info {
            font-size: 11px;
            color: #6b7280;
            margin-top: 8px;
            padding: 8px;
            background: #f3f4f6;
            border-radius: 8px;
        }
        .jkt48-empty-state {
            text-align: center;
            padding: 40px;
            color: #9ca3af;
        }
        .jkt48-price-note {
            font-size: 10px;
            color: #f59e0b;
            background: #fffbeb;
            padding: 4px 8px;
            border-radius: 4px;
            margin-left: 8px;
        }
    `);

    // ==================== UTILITY FUNCTIONS ====================
    function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

    function showStatus(message, type = 'info') {
        const statusDiv = document.getElementById('jkt48-status');
        if (statusDiv) {
            statusDiv.textContent = message;
            statusDiv.className = `jkt48-status ${type}`;
            setTimeout(() => {
                if (statusDiv.textContent === message) statusDiv.textContent = '';
            }, 4000);
        }
    }

    function formatPrice(price) {
        return new Intl.NumberFormat('id-ID').format(price || 0);
    }

    function escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // ==================== MINIMIZE FUNCTION ====================
    function toggleMinimize() {
        const panel = document.getElementById('jkt48-panel');
        const toggleBtn = document.getElementById('toggle-panel');
        if (panel) {
            panel.classList.toggle('minimized');
            isMinimized = panel.classList.contains('minimized');
            if (toggleBtn) {
                toggleBtn.textContent = isMinimized ? '+' : '−';
            }
            // Save minimized state to storage
            GM_setValue('panelMinimized', isMinimized);
        }
    }

    // ==================== GET AUTH TOKEN ====================
    function getAuthToken() {
        try {
            const nuxtScript = document.getElementById('__NUXT_DATA__');
            if (nuxtScript && nuxtScript.textContent) {
                const data = JSON.parse(nuxtScript.textContent);
                if (data[2] && data[2]['$sauth:data'] && data[2]['$sauth:data'].user) {
                    return data[2]['$sauth:data'].user.access_token;
                }
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    // ==================== FETCH POINTS ====================
    function fetchPoints() {
        try {
            const nuxtScript = document.getElementById('__NUXT_DATA__');
            if (nuxtScript && nuxtScript.textContent) {
                const data = JSON.parse(nuxtScript.textContent);
                if (data[2] && data[2]['$sauth:data'] && data[2]['$sauth:data'].user && data[2]['$sauth:data'].user.profile) {
                    const profile = data[2]['$sauth:data'].user.profile;
                    userPoints.jktPoint = profile.jkt_point || profile.point || 0;
                    userPoints.bonusPoint = profile.bonus_point || 0;
                    userProfile = profile;
                    updatePointsDisplay();
                    return;
                }
            }
        } catch (e) {
            console.error('Failed to fetch points:', e);
        }
        updatePointsDisplay();
    }

    // ==================== EXTRACT SESSIONS FROM PAGE ====================
    function extractSessionsFromPage() {
        const sessions = [];
        const sessionMap = new Map();

        // Method 1: Look for session_detail in Nuxt data
        try {
            const nuxtScript = document.getElementById('__NUXT_DATA__');
            if (nuxtScript && nuxtScript.textContent) {
                const data = JSON.parse(nuxtScript.textContent);
                function searchForSessions(obj, depth = 0) {
                    if (depth > 10) return;
                    if (!obj || typeof obj !== 'object') return;

                    if (obj.session_detail && Array.isArray(obj.session_detail)) {
                        for (const session of obj.session_detail) {
                            const name = session.jkt48_member_name || session.member_name || session.name;
                            if (name) {
                                let sessionTime = null;
                                if (session.start_time) {
                                    sessionTime = `${session.start_time.substring(0,5)} - ${session.end_time ? session.end_time.substring(0,5) : ''}`;
                                }
                                const rawSessionNum = session.session_number || 1;
                                const uniqueKey = `${name}_${rawSessionNum}_${sessionTime || ''}`;
                                if (!sessionMap.has(uniqueKey)) {
                                    sessionMap.set(uniqueKey, {
                                        name: name,
                                        rawSessionNumber: rawSessionNum,
                                        sessionTime: sessionTime,
                                        laneNumber: session.lane_number || null,
                                        laneText: session.lane_text || null,
                                        availableQuota: session.available_quota || 0,
                                        price: session.price || 0,
                                        isAvailable: (session.available_quota || 0) > 0
                                    });
                                }
                            }
                        }
                    }

                    if (obj.exclusive_bonus && Array.isArray(obj.exclusive_bonus)) {
                        for (const bonus of obj.exclusive_bonus) {
                            const name = bonus.jkt48_member_name || bonus.member_name || bonus.name;
                            if (name) {
                                let sessionTime = null;
                                if (bonus.start_time) {
                                    sessionTime = `${bonus.start_time.substring(0,5)} - ${bonus.end_time ? bonus.end_time.substring(0,5) : ''}`;
                                }
                                const rawSessionNum = bonus.session_number || 1;
                                const uniqueKey = `${name}_${rawSessionNum}_${sessionTime || ''}`;
                                if (!sessionMap.has(uniqueKey)) {
                                    sessionMap.set(uniqueKey, {
                                        name: name,
                                        rawSessionNumber: rawSessionNum,
                                        sessionTime: sessionTime,
                                        laneNumber: bonus.lane_number || null,
                                        laneText: bonus.lane_text || null,
                                        availableQuota: bonus.available_quota || 0,
                                        price: bonus.price || 0,
                                        isAvailable: (bonus.available_quota || 0) > 0
                                    });
                                }
                            }
                        }
                    }

                    for (const key in obj) {
                        if (obj[key] && typeof obj[key] === 'object') {
                            searchForSessions(obj[key], depth + 1);
                        }
                    }
                }
                searchForSessions(data);
            }
        } catch (e) {
            console.error('Nuxt data extraction failed:', e);
        }

        // Method 2: Look for session groups in DOM (fallback)
        if (sessionMap.size === 0) {
            const sessionGroups = document.querySelectorAll('[class*="session-group"], .group\\/session, [class*="session"]');

            for (const group of sessionGroups) {
                let rawSessionNum = 1;
                let sessionTime = null;

                const header = group.querySelector('div:first-child, .font-bold, h3, h2');
                if (header) {
                    const match = header.textContent.match(/Session\s+(\d+)/i);
                    if (match) rawSessionNum = parseInt(match[1]);
                }

                const timeEl = group.querySelector('[class*="time"], .text-sm');
                if (timeEl) {
                    const timeMatch = timeEl.textContent.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
                    if (timeMatch) {
                        sessionTime = `${timeMatch[1]} - ${timeMatch[2]}`;
                    }
                }

                const memberRows = group.querySelectorAll('.py-4, [class*="member-item"], .border-b');
                for (const row of memberRows) {
                    const nameEl = row.querySelector('.font-bold, [class*="member-name"], .line-clamp-2');
                    if (nameEl) {
                        const name = nameEl.textContent.trim();
                        if (name && name.length > 2 && name.length < 50) {
                            let availableQuota = 0;
                            let price = 0;
                            let laneText = null;

                            const laneEl = row.querySelector('[class*="lane"], .text-sm');
                            if (laneEl) {
                                laneText = laneEl.textContent.trim();
                            }

                            const quotaEl = row.querySelector('[class*="quota"], [class*="remaining"]');
                            if (quotaEl) {
                                const match = quotaEl.textContent.match(/\d+/);
                                if (match) availableQuota = parseInt(match[0]);
                            }

                            const priceEl = row.querySelector('[class*="price"]');
                            if (priceEl) {
                                const match = priceEl.textContent.match(/\d[\d,.]*/);
                                if (match) price = parseInt(match[0].replace(/,/g, ''));
                            }

                            const isSoldOut = row.textContent.includes('Sold Out');
                            const uniqueKey = `${name}_${rawSessionNum}_${sessionTime || ''}`;

                            if (!sessionMap.has(uniqueKey)) {
                                sessionMap.set(uniqueKey, {
                                    name: name,
                                    rawSessionNumber: rawSessionNum,
                                    sessionTime: sessionTime,
                                    laneText: laneText,
                                    laneNumber: laneText ? parseInt(laneText.match(/\d+/)) : null,
                                    availableQuota: availableQuota,
                                    price: price,
                                    isAvailable: !isSoldOut && availableQuota > 0
                                });
                            }
                        }
                    }
                }
            }
        }

        for (const session of sessionMap.values()) {
            sessions.push(session);
        }

        return sessions;
    }

    // ==================== GROUP SESSIONS BY TIME RANGE ====================
    function groupByTimeRange(sessions) {
        const groups = new Map();

        for (const session of sessions) {
            // Only include sessions that have a valid time range
            if (!session.sessionTime || session.sessionTime === '') {
                continue;
            }

            const displayNum = getDisplaySessionNumber(session.rawSessionNumber);
            const groupKey = `${displayNum}_${session.sessionTime}`;

            if (!groups.has(groupKey)) {
                groups.set(groupKey, {
                    displayNumber: displayNum,
                    rawNumber: session.rawSessionNumber,
                    sessionTime: session.sessionTime,
                    members: []
                });
            }
            groups.get(groupKey).members.push(session);
        }

        const sortedGroups = Array.from(groups.values()).sort((a, b) => {
            if (a.rawNumber !== b.rawNumber) return a.rawNumber - b.rawNumber;
            if (a.sessionTime && b.sessionTime) return a.sessionTime.localeCompare(b.sessionTime);
            return 0;
        });

        return sortedGroups;
    }

    // ==================== LOAD DATA FROM CURRENT PAGE ====================
    function loadDataFromCurrentPage() {
        if (isLoading) return;
        isLoading = true;

        showStatus('Loading session data...', 'info');

        try {
            fetchPoints();

            const sessions = extractSessionsFromPage();

            if (sessions && sessions.length > 0) {
                const groupedSessions = groupByTimeRange(sessions);

                currentSessions = sessions;
                previousSessions = JSON.parse(JSON.stringify(sessions));
                mergeSelectedSessions();
                renderGroupedSessionsList(groupedSessions);
                calculateTotal();

                const match = window.location.href.match(/code=([A-Z0-9]+)/i);
                if (match) {
                    currentProductCode = match[1];
                    currentProductUrl = window.location.href;
                    const inputField = document.getElementById('jkt48-input');
                    if (inputField && !inputField.value) {
                        inputField.value = currentProductUrl;
                    }
                    const productType = getProductType();
                    if (productType === 'OEXT') {
                        showStatus(`OEXT product detected - Fixed price: Rp ${formatPrice(CONFIG.OEXT_FIXED_PRICE)} per item`, 'info');
                    } else if (productType === 'OEXH') {
                        showStatus(`OEXH product detected - Fixed price: Rp ${formatPrice(CONFIG.OEXH_FIXED_PRICE)} per item`, 'info');
                    }
                }

                showStatus(`Loaded ${sessions.length} members in ${groupedSessions.length} time slots`, 'success');
            } else {
                const container = document.getElementById('jkt48-sessions-list');
                if (container) {
                    container.innerHTML = `
                        <div class="jkt48-empty-state">
                            <div style="font-size: 48px;">📦</div>
                            <div style="margin-top: 8px;">No session data found</div>
                            <div style="font-size: 11px; margin-top: 8px;">Make sure you're on an exclusive purchase page</div>
                        </div>
                    `;
                }
                showStatus('No sessions found. Navigate to an exclusive purchase page.', 'warning');
            }
        } catch (e) {
            console.error('Error loading data:', e);
            showStatus('Error loading data: ' + e.message, 'error');
        } finally {
            isLoading = false;
        }
    }

    // ==================== MERGE SELECTED SESSIONS ====================
    function mergeSelectedSessions() {
        const newSelected = {};
        for (const session of currentSessions) {
            const key = `${session.name}_${session.rawSessionNumber}_${session.sessionTime || ''}`;
            if (selectedSessions[key] !== undefined) {
                newSelected[key] = selectedSessions[key];
            } else {
                newSelected[key] = { qty: 0 };
            }
        }
        selectedSessions = newSelected;
        if (CONFIG.saveSelections) {
            GM_setValue('selectedSessions', selectedSessions);
        }
    }

    // ==================== CALCULATE TOTAL ====================
    function calculateTotal() {
        totalPrice = 0;
        let hasPreselectedSoldOut = false;

        for (const session of currentSessions) {
            const key = `${session.name}_${session.rawSessionNumber}_${session.sessionTime || ''}`;
            const qty = selectedSessions[key]?.qty || 0;
            const price = getMemberPrice(session.price);
            totalPrice += qty * price;
            if (qty > 0 && !session.isAvailable) {
                hasPreselectedSoldOut = true;
            }
        }

        updateTotalDisplay(hasPreselectedSoldOut);
        return totalPrice;
    }

    function updateTotalDisplay(hasPreselectedSoldOut = false) {
        const totalItems = Object.values(selectedSessions).reduce((sum, data) => sum + (data?.qty || 0), 0);

        const itemsEl = document.getElementById('total-items');
        const priceEl = document.getElementById('total-price');
        const payEl = document.getElementById('total-pay');

        if (itemsEl) itemsEl.textContent = totalItems;
        if (priceEl) priceEl.textContent = `Rp ${formatPrice(totalPrice)}`;
        if (payEl) payEl.textContent = `Rp ${formatPrice(totalPrice)}`;

        const selectedPayment = document.querySelector('input[name="payment"]:checked')?.value || CONFIG.defaultPaymentMethod;
        const hasEnoughPoints = selectedPayment === 'JKT48_POINT'
            ? (userPoints.jktPoint || 0) >= totalPrice
            : (userPoints.bonusPoint || 0) >= totalPrice;

        const warningElem = document.getElementById('insufficient-points-warning');
        const preselectElem = document.getElementById('preselect-warning');

        if (warningElem) {
            if (totalPrice > 0 && !hasEnoughPoints) {
                warningElem.style.display = 'block';
                warningElem.innerHTML = `⚠️ Insufficient ${selectedPayment === 'JKT48_POINT' ? 'JKT48 Points' : 'Bonus Points'}! Need Rp ${formatPrice(totalPrice)} but have Rp ${formatPrice(selectedPayment === 'JKT48_POINT' ? (userPoints.jktPoint || 0) : (userPoints.bonusPoint || 0))}`;
            } else {
                warningElem.style.display = 'none';
            }
        }

        if (preselectElem) {
            if (hasPreselectedSoldOut) {
                preselectElem.style.display = 'block';
                preselectElem.innerHTML = '⚠️ Some selected members are currently sold out. Your quantity will be applied when they become available.';
            } else {
                preselectElem.style.display = 'none';
            }
        }
    }

    // ==================== RENDER GROUPED SESSIONS LIST ====================
    function renderGroupedSessionsList(groups) {
        const container = document.getElementById('jkt48-sessions-list');
        const sessionCount = document.getElementById('jkt48-member-count');

        if (!container) return;

        if (!groups || groups.length === 0) {
            container.innerHTML = `
                <div class="jkt48-empty-state">
                    <div style="font-size: 48px;">${searchQuery ? '🔍' : '📭'}</div>
                    <div>${searchQuery ? `No members found matching "${searchQuery}"` : 'No session data loaded'}</div>
                </div>
            `;
            if (sessionCount) sessionCount.textContent = `0 members`;
            return;
        }

        // Filter groups to only those with members matching search
        let filteredGroups = groups;
        if (searchQuery) {
            filteredGroups = groups.filter(group =>
                group.members.some(member => member.name.toLowerCase().includes(searchQuery))
            );
        }

        // If no groups match after search filter
        if (filteredGroups.length === 0) {
            container.innerHTML = `
                <div class="jkt48-empty-state">
                    <div style="font-size: 48px;">🔍</div>
                    <div>No members found matching "${searchQuery}"</div>
                </div>
            `;
            if (sessionCount) sessionCount.textContent = `0 members`;
            return;
        }

        // Calculate total members across filtered groups
        const totalMembers = filteredGroups.reduce((sum, g) => {
            let memberCount = g.members.length;
            if (searchQuery) {
                memberCount = g.members.filter(m => m.name.toLowerCase().includes(searchQuery)).length;
            }
            return sum + memberCount;
        }, 0);

        const totalSelected = Object.values(selectedSessions).reduce((sum, data) => sum + (data?.qty || 0), 0);

        if (sessionCount) {
            if (searchQuery) {
                sessionCount.textContent = `${totalMembers} members found (${totalSelected} selected)`;
            } else {
                sessionCount.textContent = `${totalMembers} members (${totalSelected} selected)`;
            }
        }

        let html = '';
        let groupIndex = 0;

        for (const group of filteredGroups) {
            const groupId = `group-${groupIndex}`;
            const isExpanded = expandedGroups.has(groupId);

            // Filter members within the group to only those matching search
            let displayMembers = group.members;
            if (searchQuery) {
                displayMembers = group.members.filter(member =>
                    member.name.toLowerCase().includes(searchQuery)
                );
            }

            // Skip if no members in this group match the search
            if (displayMembers.length === 0) {
                continue;
            }

            let groupTotal = 0;
            for (const member of displayMembers) {
                const key = `${member.name}_${member.rawSessionNumber}_${member.sessionTime || ''}`;
                const qty = selectedSessions[key]?.qty || 0;
                const price = getMemberPrice(member.price);
                groupTotal += qty * price;
            }

            const headerText = `🎟️ Session ${group.displayNumber} ⏰ ${escapeHtml(group.sessionTime)}`;

            html += `
                <div class="jkt48-session-group">
                    <div class="jkt48-session-header" data-group-id="${groupId}">
                        <span>${headerText}</span>
                        <span style="display: flex; gap: 12px; align-items: center;">
                            ${groupTotal > 0 ? `<span style="font-size: 12px;">Rp ${formatPrice(groupTotal)}</span>` : ''}
                            <span class="collapse-icon">${isExpanded ? '▼' : '▶'}</span>
                        </span>
                    </div>
                    <div class="jkt48-session-items ${isExpanded ? '' : 'collapsed'}" id="${groupId}">
            `;

            // Sort members by lane number
            const sortedMembers = [...displayMembers].sort((a, b) => {
                const laneA = a.laneNumber || 999;
                const laneB = b.laneNumber || 999;
                return laneA - laneB;
            });

            for (const member of sortedMembers) {
                const key = `${member.name}_${member.rawSessionNumber}_${member.sessionTime || ''}`;
                const currentQty = selectedSessions[key]?.qty || 0;
                const isSoldOut = !member.isAvailable || member.availableQuota === 0;
                const isLowStock = member.isAvailable && member.availableQuota <= 3 && member.availableQuota > 0;
                const hasPreselection = currentQty > 0;
                const maxAvailable = member.availableQuota > 0 ? member.availableQuota : 999;
                const price = getMemberPrice(member.price);

                let statusText = '', statusClass = '';
                if (isSoldOut) {
                    statusText = hasPreselection ? '📝 Pre-Selected' : 'Sold Out';
                    statusClass = hasPreselection ? 'preselected' : 'soldout';
                } else if (isLowStock) {
                    statusText = '🔥 Low Stock';
                    statusClass = 'low';
                } else {
                    statusText = 'Available';
                    statusClass = 'available';
                }

                const laneDisplay = member.laneText ? ` 🎯 ${escapeHtml(member.laneText)}` : (member.laneNumber ? ` 🎯 Lane ${member.laneNumber}` : '');

                html += `
                    <div class="jkt48-member-item" data-member-name="${escapeHtml(member.name)}" data-session-key="${escapeHtml(key)}">
                        <div class="jkt48-member-info">
                            <div class="jkt48-member-name">
                                ${escapeHtml(member.name)}${laneDisplay}
                                ${hasPreselection && isSoldOut ? '<span class="jkt48-warning-badge">⏳ Will apply when available</span>' : ''}
                            </div>
                            <div class="jkt48-member-status ${statusClass}">${statusText}</div>
                        </div>
                        <div class="jkt48-member-meta">
                            <span class="jkt48-member-quota">📊 ${isSoldOut ? (hasPreselection ? `Pre-selected: ${currentQty}` : 'Sold out') : (member.availableQuota > 0 ? `${member.availableQuota} left` : 'Unlimited')}</span>
                            <span class="jkt48-price-info">Rp ${formatPrice(price)}</span>
                            ${getProductType() ? `<span class="jkt48-price-note">✨ ${getProductType()} Fixed Price</span>` : ''}
                        </div>
                        <div class="jkt48-member-controls">
                            <div class="jkt48-control-row">
                                <span class="jkt48-control-label">Quantity:</span>
                                <input type="number"
                                       class="jkt48-qty-input ${hasPreselection && isSoldOut ? 'preselected' : ''}"
                                       data-session-key="${escapeHtml(key)}"
                                       value="${currentQty}"
                                       min="0"
                                       max="999"
                                       step="1"
                                       style="width: 80px;">
                                <span class="jkt48-max-info">Max: ${maxAvailable > 0 && maxAvailable < 999 ? maxAvailable : '∞'}</span>
                            </div>
                        </div>
                    </div>
                `;
            }

            html += `</div></div>`;
            groupIndex++;
        }

        container.innerHTML = html;

        // Add event listeners
        container.querySelectorAll('.jkt48-qty-input').forEach(input => {
            input.removeEventListener('change', handleQuantityChange);
            input.removeEventListener('input', handleQuantityInput);
            input.addEventListener('change', handleQuantityChange);
            input.addEventListener('input', handleQuantityInput);
        });

        // Add collapse/expand handlers
        document.querySelectorAll('.jkt48-session-header').forEach(header => {
            header.addEventListener('click', (e) => {
                e.stopPropagation();
                const groupId = header.getAttribute('data-group-id');
                const content = document.getElementById(groupId);
                const icon = header.querySelector('.collapse-icon');

                if (content) {
                    if (content.classList.contains('collapsed')) {
                        content.classList.remove('collapsed');
                        if (icon) icon.textContent = '▼';
                        expandedGroups.add(groupId);
                    } else {
                        content.classList.add('collapsed');
                        if (icon) icon.textContent = '▶';
                        expandedGroups.delete(groupId);
                    }
                }
            });
        });
    }

    function handleQuantityInput(e) {
        const input = e.target;
        const sessionKey = input.getAttribute('data-session-key');
        let value = parseInt(input.value);

        if (isNaN(value)) value = 0;
        if (value < 0) input.value = 0;
        if (value > 999) input.value = 999;

        if (!selectedSessions[sessionKey]) {
            selectedSessions[sessionKey] = { qty: 0 };
        }
        selectedSessions[sessionKey].qty = parseInt(input.value);

        if (CONFIG.saveSelections) {
            GM_setValue('selectedSessions', selectedSessions);
        }
        calculateTotal();

        const session = currentSessions.find(s => {
            const key = `${s.name}_${s.rawSessionNumber}_${s.sessionTime || ''}`;
            return key === sessionKey;
        });
        if (session) {
            const isSoldOut = !session.isAvailable || session.availableQuota === 0;
            const hasPreselection = parseInt(input.value) > 0;
            if (isSoldOut && hasPreselection) {
                input.classList.add('preselected');
            } else {
                input.classList.remove('preselected');
            }
        }
    }

    function handleQuantityChange(e) {
        const input = e.target;
        const sessionKey = input.getAttribute('data-session-key');
        let value = parseInt(input.value);

        if (isNaN(value)) value = 0;
        if (value < 0) value = 0;
        if (value > 999) value = 999;

        input.value = value;
        if (!selectedSessions[sessionKey]) {
            selectedSessions[sessionKey] = { qty: 0 };
        }
        selectedSessions[sessionKey].qty = value;

        if (CONFIG.saveSelections) {
            GM_setValue('selectedSessions', selectedSessions);
        }
        calculateTotal();
    }

    // ==================== SEARCH HANDLER ====================
    function handleSearch(e) {
        searchQuery = e.target.value.toLowerCase();

        const groups = groupByTimeRange(currentSessions);

        let filteredGroups = groups;
        if (searchQuery) {
            filteredGroups = groups.filter(group =>
                group.members.some(member => member.name.toLowerCase().includes(searchQuery))
            );
        }

        renderGroupedSessionsList(filteredGroups);
    }

    // ==================== AUTO ACTIONS ====================
    const AutoActions = {
        findMemberRow: function(memberName, rawSessionNumber, sessionTime) {
            const memberRows = document.querySelectorAll('.py-4.border-b, [class*="session_detail"], .border-b, [class*="member-item"]');

            for (const row of memberRows) {
                const nameEl = row.querySelector('.font-bold, [class*="member-name"], .line-clamp-2');
                if (!nameEl) continue;

                const rowName = nameEl.textContent.trim();
                if (rowName !== memberName) continue;

                if (rawSessionNumber) {
                    const displayNum = getDisplaySessionNumber(rawSessionNumber);
                    if (!row.textContent.includes(`Session ${displayNum}`) && !row.textContent.includes(`Session ${rawSessionNumber}`)) {
                        continue;
                    }
                }

                if (sessionTime) {
                    const timeMatch = row.textContent.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
                    if (timeMatch) {
                        const timeStr = `${timeMatch[1]} - ${timeMatch[2]}`;
                        if (timeStr !== sessionTime) {
                            continue;
                        }
                    }
                }

                return row;
            }
            return null;
        },

        applySelections: async function() {
            if (isProcessing) return false;
            isProcessing = true;

            try {
                await new Promise(r => setTimeout(r, 1000));

                let appliedCount = 0;
                let notFoundCount = 0;

                for (const [key, data] of Object.entries(selectedSessions)) {
                    const desiredQty = data.qty || 0;
                    if (desiredQty === 0) continue;

                    const parts = key.split('_');
                    const memberName = parts[0];
                    const rawSessionNumber = parseInt(parts[1]);
                    const sessionTime = parts.slice(2).join('_');

                    const targetRow = this.findMemberRow(memberName, rawSessionNumber, sessionTime || null);

                    if (!targetRow) {
                        notFoundCount++;
                        continue;
                    }

                    targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    await new Promise(r => setTimeout(r, 200));

                    const qtyInput = targetRow.querySelector('input[type="number"], [class*="qty-input"]');
                    if (qtyInput) {
                        qtyInput.value = desiredQty;
                        qtyInput.dispatchEvent(new Event('change', { bubbles: true }));
                        qtyInput.dispatchEvent(new Event('input', { bubbles: true }));
                        appliedCount++;
                    } else {
                        const incrementBtn = targetRow.querySelector('button:last-child');
                        if (incrementBtn && incrementBtn.textContent === '+') {
                            for (let i = 0; i < desiredQty; i++) {
                                incrementBtn.click();
                                await new Promise(r => setTimeout(r, 100));
                            }
                            appliedCount++;
                        }
                    }
                }

                const selectedPayment = document.querySelector('input[name="payment"]:checked')?.value || CONFIG.defaultPaymentMethod;
                const paymentRadios = document.querySelectorAll('input[type="radio"]');
                for (const radio of paymentRadios) {
                    const text = (radio.parentElement?.innerText || '').toLowerCase();
                    if (selectedPayment === 'JKT48_POINT' && (text.includes('jkt48 point') || radio.value === 'JKT48_POINT')) {
                        radio.click();
                        break;
                    } else if (selectedPayment === 'BONUS_POINT' && (text.includes('bonus point') || radio.value === 'BONUS_POINT')) {
                        radio.click();
                        break;
                    }
                }

                showStatus(`Applied ${appliedCount} selections${notFoundCount > 0 ? ` (${notFoundCount} not found)` : ''}`, appliedCount > 0 ? 'success' : 'warning');
                return appliedCount > 0;

            } catch (error) {
                console.error('Apply selections error:', error);
                showStatus('Error applying selections', 'error');
                return false;
            } finally {
                isProcessing = false;
            }
        },

        agreeToTerms: async function() {
            try {
                let termsBtn = null;
                const allBtns = document.querySelectorAll('button');
                for (const btn of allBtns) {
                    if (btn.innerText.includes('Menyetujui') || btn.innerText.includes('Agree')) {
                        termsBtn = btn;
                        break;
                    }
                }
                if (!termsBtn) return false;

                termsBtn.click();
                await new Promise(r => setTimeout(r, 1500));

                const modalAgreeBtn = Array.from(document.querySelectorAll('button')).find(btn =>
                    btn.innerText.includes('Setuju') || btn.innerText.includes('Agree') || btn.innerText.includes('同意'));
                if (modalAgreeBtn) {
                    modalAgreeBtn.click();
                    return true;
                }
                return false;
            } catch (error) {
                return false;
            }
        },

        submitPurchase: async function() {
            try {
                const termsBtn = Array.from(document.querySelectorAll('button')).find(btn =>
                    btn.innerText.includes('Menyetujui') || btn.innerText.includes('Agree'));
                if (termsBtn) {
                    await this.agreeToTerms();
                    await new Promise(r => setTimeout(r, 1000));
                }

                const submitBtn = Array.from(document.querySelectorAll('button')).find(btn =>
                    btn.innerText.includes('Konfirmasi') || btn.innerText.includes('Submit') || btn.innerText.includes('Bayar') || btn.innerText.includes('Confirm'));
                if (!submitBtn || submitBtn.disabled) return false;

                submitBtn.click();
                showStatus('✅ Purchase submitted!', 'success');
                return true;
            } catch (error) {
                return false;
            }
        },

        completePurchase: async function() {
            showStatus('Starting auto-purchase flow...', 'info');
            const applied = await this.applySelections();
            if (!applied) {
                showStatus('Failed to apply selections', 'error');
                return false;
            }
            await new Promise(r => setTimeout(r, CONFIG.autoSubmitDelay));
            const submitted = await this.submitPurchase();
            if (submitted) showStatus('Auto-purchase completed!', 'success');
            else showStatus('Auto-purchase failed', 'error');
            return submitted;
        }
    };

    // ==================== INPUT PROCESSING ====================
    function processInput(input) {
        input = input.trim();

        const codeMatch = input.match(/^(OEXT|OEXH)[A-Z0-9]+$/i);
        if (codeMatch) {
            const productCode = input.toUpperCase();
            const url = `https://jkt48.com/purchase/exclusive?code=${productCode}`;
            return { type: 'code', value: productCode, url: url };
        }

        const urlMatch = input.match(/code=([A-Z0-9]+)/i);
        if (urlMatch) {
            const productCode = urlMatch[1].toUpperCase();
            return { type: 'url', value: input, productCode: productCode };
        }

        return null;
    }

    // ==================== FETCH DATA ====================
    function fetchData(input) {
        const processed = processInput(input);
        if (!processed) {
            showStatus('Invalid input. Please enter a product code (OEXT105/OEXH123) or a valid purchase URL', 'error');
            return;
        }

        showStatus(`Navigating to ${processed.url || processed.value}...`, 'info');

        currentProductCode = processed.productCode;
        currentProductUrl = processed.type === 'url' ? processed.value : processed.url;

        const inputField = document.getElementById('jkt48-input');
        if (inputField) {
            inputField.value = processed.type === 'url' ? processed.value : processed.productCode;
        }

        if (Object.keys(selectedSessions).length > 0) {
            localStorage.setItem('jkt48_selected_sessions', JSON.stringify(selectedSessions));
            localStorage.setItem('jkt48_payment_method', CONFIG.defaultPaymentMethod);
            localStorage.setItem('jkt48_apply_only', 'true');
        }

        window.location.href = processed.url || processed.value;
    }

    // ==================== QUICK ACTIONS ====================
    function applyClearAll() {
        if (!currentSessions || currentSessions.length === 0) {
            showStatus('No session data loaded', 'warning');
            return;
        }

        for (const session of currentSessions) {
            const key = `${session.name}_${session.rawSessionNumber}_${session.sessionTime || ''}`;
            if (selectedSessions[key]) {
                selectedSessions[key].qty = 0;
            }
        }

        if (CONFIG.saveSelections) GM_setValue('selectedSessions', selectedSessions);

        const groups = groupByTimeRange(currentSessions);
        renderGroupedSessionsList(groups);
        calculateTotal();
        showStatus('Cleared all selections', 'success');
    }

    // ==================== PURCHASE ACTIONS ====================
    async function navigateAndPurchase() {
        const input = document.getElementById('jkt48-input')?.value;
        if (!input) {
            showStatus('Please enter a product code or URL', 'warning');
            return;
        }

        const processed = processInput(input);
        if (!processed) {
            showStatus('Invalid input. Please enter a product code (OEXT105/OEXH123) or a valid purchase URL', 'error');
            return;
        }

        localStorage.setItem('jkt48_selected_sessions', JSON.stringify(selectedSessions));
        localStorage.setItem('jkt48_payment_method', CONFIG.defaultPaymentMethod);
        localStorage.setItem('jkt48_apply_only', 'true');

        showStatus(`Navigating to ${processed.url || processed.value}...`, 'info');
        await delay(500);
        window.location.href = processed.url || processed.value;
    }

    async function instantPurchase() {
        const input = document.getElementById('jkt48-input')?.value;
        if (!input) {
            showStatus('Please enter a product code or URL', 'warning');
            return;
        }

        const processed = processInput(input);
        if (!processed) {
            showStatus('Invalid input. Please enter a product code (OEXT105/OEXH123) or a valid purchase URL', 'error');
            return;
        }

        localStorage.setItem('jkt48_selected_sessions', JSON.stringify(selectedSessions));
        localStorage.setItem('jkt48_payment_method', CONFIG.defaultPaymentMethod);
        localStorage.setItem('jkt48_auto_submit', 'true');

        showStatus(`Navigating and will auto-purchase...`, 'info');
        await delay(500);
        window.location.href = processed.url || processed.value;
    }

    // ==================== UPDATE POINTS DISPLAY ====================
    function updatePointsDisplay() {
        const jktElem = document.getElementById('jkt-point-value');
        const bonusElem = document.getElementById('bonus-point-value');
        const userInfoElem = document.getElementById('user-info');

        if (jktElem) jktElem.textContent = formatPrice(userPoints.jktPoint);
        if (bonusElem) bonusElem.textContent = formatPrice(userPoints.bonusPoint);

        if (userInfoElem && userProfile) {
            userInfoElem.innerHTML = `
                👤 ${escapeHtml(userProfile.full_name || userProfile.nickname || 'Member')}<br>
                📧 ${escapeHtml(userProfile.email || '')}<br>
                🆔 Member since: ${userProfile.created_date ? new Date(userProfile.created_date).toLocaleDateString() : 'N/A'}
            `;
        }

        calculateTotal();
    }

    // ==================== GLOBAL LISTENER REGISTRATION ====================
    function registerGlobalListeners() {
        window.addEventListener('load', () => {
            console.log('Page loaded, loading data...');
            setTimeout(() => loadDataFromCurrentPage(), 500);

            const savedAutoSubmit = localStorage.getItem('jkt48_auto_submit') === 'true';
            const savedApplyOnly = localStorage.getItem('jkt48_apply_only') === 'true';

            if (savedAutoSubmit) {
                console.log('Auto-submit pending, starting purchase flow...');
                setTimeout(() => AutoActions.completePurchase(), CONFIG.autoApplyDelay);
                localStorage.removeItem('jkt48_auto_submit');
                localStorage.removeItem('jkt48_apply_only');
            } else if (savedApplyOnly) {
                console.log('Auto-apply pending...');
                setTimeout(() => AutoActions.applySelections(), CONFIG.autoApplyDelay);
                localStorage.removeItem('jkt48_apply_only');
            }
        });
    }

    // ==================== CREATE FLOATING PANEL ====================
    function createPanel() {
        if (panelCreated) return;
        panelCreated = true;

        const existing = document.getElementById('jkt48-panel');
        if (existing) existing.remove();

        const panel = document.createElement('div');
        panel.className = 'jkt48-auto-panel';
        panel.id = 'jkt48-panel';
        panel.innerHTML = `
            <div class="jkt48-panel-header" id="panel-header">
                <div class="jkt48-panel-title">🎯 JKT48 Auto Purchase <span class="jkt48-badge">v32</span></div>
                <button class="jkt48-panel-toggle" id="toggle-panel">${isMinimized ? '+' : '−'}</button>
            </div>
            <div class="jkt48-panel-content">
                <div class="jkt48-input-section">
                    <label class="jkt48-input-label">🔗 Product Code or URL</label>
                    <input type="text" class="jkt48-input-field" id="jkt48-input" placeholder="OEXT105 or OEXH123 or full URL">
                    <div class="jkt48-input-actions">
                        <button class="jkt48-input-btn" id="use-current-url">📍 Use Current</button>
                        <button class="jkt48-input-btn primary" id="fetch-data-btn">🔍 Fetch Data</button>
                        <button class="jkt48-input-btn refresh" id="auto-purchase-btn">⚡ Auto Purchase</button>
                    </div>
                    <div class="jkt48-product-info">💡 OEXT: Rp 180,000 | OEXH: Rp 50,000 per item<br>Search only shows matching members</div>
                </div>

                <div class="jkt48-points-section">
                    <div>💰 My Points Balance</div>
                    <div class="jkt48-points-values">
                        <div>💎 JKT48 Point: <span id="jkt-point-value">0</span></div>
                        <div>⭐ Bonus Point: <span id="bonus-point-value">0</span></div>
                    </div>
                    <div id="user-info" class="jkt48-user-info"></div>
                    <button class="jkt48-refresh-points" id="refresh-points-btn">⟳ Refresh Points</button>
                </div>

                <div class="jkt48-total-section">
                    <div class="jkt48-total-row"><span>Total Items:</span><span id="total-items">0</span></div>
                    <div class="jkt48-total-row"><span>Total Price:</span><span id="total-price">Rp 0</span></div>
                    <div class="jkt48-total-row total"><span>💰 Total to Pay:</span><span id="total-pay">Rp 0</span></div>
                    <div id="insufficient-points-warning" style="display:none;"></div>
                </div>

                <div id="preselect-warning" class="jkt48-preselect-note" style="display:none;"></div>

                <div class="jkt48-members-header">
                    <span class="jkt48-members-title">👥 Members by Time Slot</span>
                    <span class="jkt48-member-count" id="jkt48-member-count">0 members</span>
                </div>

                <div class="jkt48-search-section">
                    <input type="text" class="jkt48-search-input" id="member-search" placeholder="🔍 Search member name...">
                </div>

                <div class="jkt48-sessions-list" id="jkt48-sessions-list">
                    <div class="jkt48-empty-state">
                        <div style="font-size: 48px;">📦</div>
                        <div>Enter product code or URL and click Fetch Data</div>
                    </div>
                </div>

                <div class="jkt48-payment-section">
                    <div>💳 Payment Method</div>
                    <div class="jkt48-payment-options">
                        <label><input type="radio" name="payment" value="JKT48_POINT" ${CONFIG.defaultPaymentMethod === 'JKT48_POINT' ? 'checked' : ''}> 💰 JKT48 Point</label>
                        <label><input type="radio" name="payment" value="BONUS_POINT" ${CONFIG.defaultPaymentMethod === 'BONUS_POINT' ? 'checked' : ''}> ⭐ Bonus Point</label>
                    </div>
                </div>

                <div class="jkt48-action-buttons">
                    <button class="jkt48-btn jkt48-btn-primary" id="apply-btn">✅ Apply to Current Page</button>
                    <button class="jkt48-btn jkt48-btn-secondary" id="navigate-purchase-btn">🚀 Navigate and Purchase</button>
                    <button class="jkt48-btn jkt48-btn-gray" id="clear-all-btn">🗑️ Clear All Selections</button>
                </div>

                <div id="jkt48-status" class="jkt48-status"></div>
            </div>
        `;

        document.body.appendChild(panel);

        // Apply saved minimized state
        if (isMinimized) {
            panel.classList.add('minimized');
        }

        if (CONFIG.saveSelections) {
            const saved = GM_getValue('selectedSessions', {});
            if (saved && Object.keys(saved).length > 0) {
                selectedSessions = saved;
            }
        }

        const savedPayment = GM_getValue('defaultPaymentMethod', CONFIG.defaultPaymentMethod);
        CONFIG.defaultPaymentMethod = savedPayment;

        // Event listeners
        document.getElementById('toggle-panel')?.addEventListener('click', toggleMinimize);

        document.getElementById('use-current-url')?.addEventListener('click', () => {
            const input = document.getElementById('jkt48-input');
            if (input) input.value = window.location.href;
            showStatus('Input set to current page URL', 'info');
        });

        document.getElementById('fetch-data-btn')?.addEventListener('click', () => {
            const input = document.getElementById('jkt48-input')?.value;
            if (!input) {
                showStatus('Please enter a product code or URL', 'warning');
                return;
            }
            fetchData(input);
        });

        document.getElementById('auto-purchase-btn')?.addEventListener('click', async () => {
            const input = document.getElementById('jkt48-input')?.value;
            if (!input) {
                showStatus('Please enter a product code or URL', 'warning');
                return;
            }

            const processed = processInput(input);
            if (!processed) {
                showStatus('Invalid input. Please enter a product code (OEXT105/OEXH123) or a valid purchase URL', 'error');
                return;
            }

            localStorage.setItem('jkt48_selected_sessions', JSON.stringify(selectedSessions));
            localStorage.setItem('jkt48_payment_method', CONFIG.defaultPaymentMethod);
            localStorage.setItem('jkt48_auto_submit', 'true');

            showStatus(`Starting auto-purchase for ${processed.productCode}...`, 'info');
            window.location.href = processed.url || processed.value;
        });

        document.getElementById('refresh-points-btn')?.addEventListener('click', () => {
            loadDataFromCurrentPage();
            showStatus('Points refreshed', 'success');
        });

        document.getElementById('apply-btn')?.addEventListener('click', async () => {
            await AutoActions.applySelections();
        });

        document.getElementById('navigate-purchase-btn')?.addEventListener('click', navigateAndPurchase);
        document.getElementById('clear-all-btn')?.addEventListener('click', applyClearAll);

        document.getElementById('member-search')?.addEventListener('input', handleSearch);

        document.querySelectorAll('input[name="payment"]').forEach(radio => {
            radio.addEventListener('change', (e) => {
                if (e.target.checked) {
                    CONFIG.defaultPaymentMethod = e.target.value;
                    GM_setValue('defaultPaymentMethod', e.target.value);
                    calculateTotal();
                }
            });
        });

        loadDataFromCurrentPage();

        if (window.location.href.includes('/purchase/exclusive')) {
            const input = document.getElementById('jkt48-input');
            if (input && !input.value) {
                input.value = window.location.href;
            }
            setTimeout(() => {
                const sessions = extractSessionsFromPage();
                if (sessions && sessions.length > 0) {
                    currentSessions = sessions;
                    previousSessions = JSON.parse(JSON.stringify(sessions));
                    mergeSelectedSessions();
                    const groups = groupByTimeRange(sessions);
                    renderGroupedSessionsList(groups);
                    calculateTotal();
                    showStatus(`Loaded ${sessions.length} members in ${groups.length} time slots`, 'success');
                }
            }, 1000);
        }

        setInterval(() => loadDataFromCurrentPage(), 30000);

        registerGlobalListeners();

        if (localStorage.getItem('jkt48_auto_submit') === 'true') {
            setTimeout(() => AutoActions.completePurchase(), CONFIG.autoApplyDelay);
        } else if (localStorage.getItem('jkt48_apply_only') === 'true') {
            setTimeout(() => AutoActions.applySelections(), CONFIG.autoApplyDelay);
        }
    }

    // ==================== INITIALIZATION ====================
    function init() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                createPanel();
            });
        } else {
            createPanel();
        }
        console.log('JKT48 Auto Purchase Assistant v32.0 loaded - Saves minimized state across refreshes');
    }

    init();
})();

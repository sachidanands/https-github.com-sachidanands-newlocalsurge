import React, { useState, useEffect, useRef, Suspense } from 'react';
import { Page, Plan, Lead, SEOAuditResult } from './types';
import Header from './components/Header';
import Footer from './components/Footer';
import { getStateBySlug, getDistrictBySlug } from './data/locationsData';
import SchemaMarkup from './components/SchemaMarkup';
import FaqSection from './components/FaqSection';
import WebMcpConsentModal from './components/WebMcpConsentModal';
import { initWebMcpRuntime, executeWebMcpTool, WebMcpTool } from './utils/webmcp';
import { BLOG_METADATA } from './data/blogMetadata';
import { 
  trackPageView, 
  trackPlanSelection, 
  trackContactInquiry, 
  trackPdfDownload, 
  trackLeadGeneration 
} from './utils/analytics';
import { PageSkeleton } from './components/SkeletonLoaders';
import { MagneticButton } from './components/MagneticButton';

// Code-split secondary views & heavy interactive widgets for maximum Core Web Vitals & minimum TBT
const SeoHomeTool = React.lazy(() => import('./components/SeoHomeTool'));
const BlogView = React.lazy(() => import('./components/BlogView'));
const SitemapView = React.lazy(() => import('./components/SitemapView'));
const LocalSeoView = React.lazy(() => import('./components/LocalSeoView'));
const LocalDirectoryTool = React.lazy(() => import('./components/LocalDirectoryTool'));
const AiCitationReadinessWidget = React.lazy(() => import('./components/AiCitationReadinessWidget'));
const OnboardingWizard = React.lazy(() => import('./components/OnboardingWizard'));
const LeadDashboard = React.lazy(() => import('./components/LeadDashboard'));
const AdminLoginForm = React.lazy(() => import('./components/AdminLoginForm'));
const CaseStudiesView = React.lazy(() => import('./components/CaseStudiesView'));
const DemoView = React.lazy(() => import('./components/DemoView'));
const LocationsIndexView = React.lazy(() => import('./components/LocationsIndexView'));
const LocationsStateView = React.lazy(() => import('./components/LocationsStateView'));
const LocationsDistrictView = React.lazy(() => import('./components/LocationsDistrictView'));
const DirectoryView = React.lazy(() => import('./components/DirectoryView'));
const CaliforniaView = React.lazy(() => import('./components/CaliforniaView'));
const LosAngelesSeoView = React.lazy(() => import('./components/LosAngelesSeoView'));
const PrivacyPolicy = React.lazy(() => import('./components/PrivacyPolicy'));
const TermsOfService = React.lazy(() => import('./components/TermsOfService'));
const NotFoundView = React.lazy(() => import('./components/NotFoundView'));
const CompetitorIndexView = React.lazy(() => import('./components/CompetitorIndexView'));
const CompetitorComparisonView = React.lazy(() => import('./components/CompetitorComparisonView'));
const ExploreOtherTools = React.lazy(() => import('./components/ExploreOtherTools'));
const AiFrontdeskView = React.lazy(() => import('./components/AiFrontdeskView'));
const FrontdeskDashboard = React.lazy(() => import('./components/frontdesk/FrontdeskDashboard'));

// Toggle flag to enable or disable the AI Citation Readiness Scanner component
const ENABLE_AI_CITATION_WIDGET = true;

import { STATE_DIRECTORY, CITY_DIRECTORY } from './data/directoryData';
import {
  Rocket, BarChart3, Users, Landmark, Contact, Sparkles, Check, ChevronRight,
  ArrowRight, ShieldCheck, Mail, MapPin, Clock, Search, MessageSquare, AlertCircle, Quote, Star,
  TrendingUp, Globe, CheckSquare, Zap, ExternalLink, HelpCircle, RefreshCw, Bot, CheckCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Pricing packages
const PLANS: Plan[] = [
  {
    id: 'single-page',
    name: 'Single-Page Blast',
    price: 0,
    period: 'monthly',
    description: 'Perfect for local business owners needing a free local website or small business website free setup. A high-performance alternative to a generic free website for small business builders.',
    features: [
      'Professional Single-Page Website',
      'Mobile-Responsive Design',
      'Basic On-Page SEO Setup',
      'Fast Cloud-Hosted Payload',
      'Secure SSL Certificate Enabled',
      'Domain Setup (Domain cost excluded)'
    ]
  },
  {
    id: 'starter',
    name: 'Starter Boost',
    price: 999,
    period: 'monthly',
    description: 'Empowers local brick-and-mortar storefronts to capture neighborhood search intent and drive foot traffic.',
    features: [
      'Google Business Profile Setup & Sync',
      'Local Keyword Research (10 Terms)',
      'On-Page Local SEO Basics',
      'Lead Generation Contact Form',
      'Top 20 Local Citation Syndications',
      'Monthly Search Performance Report'
    ],
    popular: true
  },
  {
    id: 'premium',
    name: 'Premium Surge',
    price: 1999,
    period: 'monthly',
    description: 'Comprehensive domination blueprint designed to crush surrounding local competition and secure high-intent search share.',
    features: [
      'Everything in Starter Boost, Plus:',
      'Comprehensive Website Content Strategy',
      'High-Authority Citation Backlinks',
      '4 Geo-Targeted Blog Posts / Month',
      'Localized Service Schema Embeds',
      'Bi-Weekly Strategy Coordination Calls',
      'Dedicated Local SEO Account Lead'
    ]
  }
];

function getPageFromPath(pathname: string): {
  page: Page;
  stateSlug: string | null;
  citySlug: string | null;
  blogSlug: string | null;
  demoSlug: string | null;
  compareSlug: string | null;
} {
  const cleanPath = pathname.replace(/\/+$/, '');
  if (cleanPath === '' || cleanPath === '/') return { page: 'home', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/about') return { page: 'about', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/why-us') return { page: 'why-us', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/local-seo') return { page: 'local-seo', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/pricing') return { page: 'pricing', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/ai-frontdesk') return { page: 'ai-frontdesk', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/ai-frontdesk/dashboard') return { page: 'ai-frontdesk-dashboard', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/seo-tool') return { page: 'seo-tool', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/contact') return { page: 'contact', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/admin' || cleanPath === '/admin/dashboard') return { page: 'admin', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (['/site-map', '/sitemap', '/sitemap.html', '/site-map.html'].includes(cleanPath)) {
    return { page: 'site-map', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  }
  if (cleanPath === '/case-studies') return { page: 'case-studies', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/privacy-policy') return { page: 'privacy-policy', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/terms-of-service') return { page: 'terms-of-service', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/california') return { page: 'locations-state', stateSlug: 'california', citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/los-angeles-seo') return { page: 'locations-district', stateSlug: 'california', citySlug: 'los-angeles', blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath === '/locations' || cleanPath === '/locations/') {
    return { page: 'locations-index', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  }
  if (cleanPath.startsWith('/locations/')) {
    const locParts = cleanPath.slice('/locations/'.length).split('/').filter(Boolean);
    if (locParts.length === 1) {
      return { page: 'locations-state', stateSlug: locParts[0], citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
    }
    if (locParts.length >= 2) {
      return { page: 'locations-district', stateSlug: locParts[0], citySlug: locParts[1], blogSlug: null, demoSlug: null, compareSlug: null };
    }
  }
  if (cleanPath === '/blog') return { page: 'blog', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  if (cleanPath.startsWith('/blog/')) {
    const slug = cleanPath.slice(6);
    return { page: 'blog', stateSlug: null, citySlug: null, blogSlug: slug, demoSlug: null, compareSlug: null };
  }
  if (cleanPath.startsWith('/demo/')) {
    const slug = cleanPath.slice(6);
    return { page: 'demo', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: slug, compareSlug: null };
  }
  if (cleanPath === '/compare' || cleanPath === '/compare/') {
    return { page: 'compare-index', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  }
  if (cleanPath.startsWith('/compare/')) {
    const slug = cleanPath.slice(9);
    return { page: 'compare-detail', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: slug };
  }

  // Parse path segments for dynamic state or city paths
  const parts = cleanPath.split('/').filter(Boolean);
  const allCityStateSlugs = Array.from(new Set(Object.values(CITY_DIRECTORY).map(c => c.stateSlug)));
  const knownStates = Array.from(new Set(['california', ...Object.keys(STATE_DIRECTORY), ...allCityStateSlugs]));

  if (parts.length === 1 && knownStates.includes(parts[0])) {
    if (parts[0] === 'california') {
      return { page: 'california', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
    }
    return { page: 'state-seo', stateSlug: parts[0], citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
  }

  if (parts.length === 2 && knownStates.includes(parts[0])) {
    if (parts[1] === 'los-angeles-seo') {
      return { page: 'los-angeles-seo', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
    }
    return { page: 'city-seo', stateSlug: parts[0], citySlug: parts[1], blogSlug: null, demoSlug: null, compareSlug: null };
  }

  return { page: '404', stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };
}

export default function App() {
  const initialRoute = typeof window !== 'undefined' 
    ? getPageFromPath(window.location.pathname) 
    : { page: 'home' as Page, stateSlug: null, citySlug: null, blogSlug: null, demoSlug: null, compareSlug: null };

  const [currentPage, setCurrentPage] = useState<Page>(() => initialRoute.page);
  const [activeArticleSlug, setActiveArticleSlug] = useState<string | null>(() => initialRoute.blogSlug);
  const [activeStateSlug, setActiveStateSlug] = useState<string | null>(() => initialRoute.stateSlug);
  const [activeCitySlug, setActiveCitySlug] = useState<string | null>(() => initialRoute.citySlug);
  const [activeDemoSlug, setActiveDemoSlug] = useState<string | null>(() => initialRoute.demoSlug);
  const [activeCompareSlug, setActiveCompareSlug] = useState<string | null>(() => initialRoute.compareSlug);
  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'yearly'>('monthly');
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(false);

  // Address Bar Routing and Synchronizer
  useEffect(() => {
    // Track Back/Forward
    const handlePopState = () => {
      const { page, stateSlug, citySlug, blogSlug, demoSlug, compareSlug } = getPageFromPath(window.location.pathname);
      setCurrentPage(page);
      setActiveStateSlug(stateSlug);
      setActiveCitySlug(citySlug);
      setActiveArticleSlug(blogSlug);
      setActiveDemoSlug(demoSlug);
      setActiveCompareSlug(compareSlug);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Sync state updates back to address bar path
  useEffect(() => {
    if (currentPage === '404') {
      return; // Preserve the current path so the user sees the URL that was not found
    }

    let path = '/';
    if (currentPage === 'about') path = '/about';
    else if (currentPage === 'why-us') path = '/why-us';
    else if (currentPage === 'local-seo') path = '/local-seo';
    else if (currentPage === 'pricing') path = '/pricing';
    else if (currentPage === 'ai-frontdesk') path = '/ai-frontdesk';
    else if (currentPage === 'ai-frontdesk-dashboard') path = '/ai-frontdesk/dashboard';
    else if (currentPage === 'seo-tool') path = '/seo-tool';
    else if (currentPage === 'contact') path = '/contact';
    else if (currentPage === 'admin') path = '/admin/dashboard';
    else if (currentPage === 'site-map') path = '/site-map';
    else if (currentPage === 'case-studies') path = '/case-studies';
    else if (currentPage === 'privacy-policy') path = '/privacy-policy';
    else if (currentPage === 'terms-of-service') path = '/terms-of-service';
    else if (currentPage === 'california') path = '/locations/california';
    else if (currentPage === 'los-angeles-seo') path = '/locations/california/los-angeles';
    else if (currentPage === 'locations-index') path = '/locations';
    else if (currentPage === 'locations-state') {
      path = activeStateSlug ? `/locations/${activeStateSlug}` : '/locations';
    } else if (currentPage === 'locations-district') {
      path = (activeStateSlug && activeCitySlug) ? `/locations/${activeStateSlug}/${activeCitySlug}` : '/locations';
    } else if (currentPage === 'blog') {
      path = activeArticleSlug ? `/blog/${activeArticleSlug}` : '/blog';
    } else if (currentPage === 'state-seo') {
      path = activeStateSlug ? `/${activeStateSlug}` : '/site-map';
    } else if (currentPage === 'city-seo') {
      path = (activeStateSlug && activeCitySlug) ? `/${activeStateSlug}/${activeCitySlug}` : '/site-map';
    } else if (currentPage === 'demo') {
      path = activeDemoSlug ? `/demo/${activeDemoSlug}` : '/pricing';
    } else if (currentPage === 'compare-index') {
      path = '/compare';
    } else if (currentPage === 'compare-detail') {
      path = activeCompareSlug ? `/compare/${activeCompareSlug}` : '/compare';
    }

    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
  }, [currentPage, activeArticleSlug, activeStateSlug, activeCitySlug, activeDemoSlug, activeCompareSlug]);

  // Scroll to top on page navigation
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [currentPage, activeArticleSlug, activeStateSlug, activeCitySlug, activeDemoSlug, activeCompareSlug]);

  // Private Admin access credentials management
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState(() => {
    return sessionStorage.getItem('isAdminLoggedIn') === 'true';
  });

  // Dynamic Noindex Metadata to deny robots crawl indexing on /admin/dashboard and 404 pages
  useEffect(() => {
    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (currentPage === 'admin' || currentPage === 'ai-frontdesk-dashboard' || currentPage === '404') {
      if (!robotsMeta) {
        robotsMeta = document.createElement('meta');
        robotsMeta.setAttribute('name', 'robots');
        document.head.appendChild(robotsMeta);
      }
      robotsMeta.setAttribute(
        'content',
        currentPage === 'admin' || currentPage === 'ai-frontdesk-dashboard'
          ? 'noindex, nofollow'
          : 'noindex, follow'
      );
    } else {
      if (robotsMeta) {
        robotsMeta.remove();
      }
    }
  }, [currentPage]);

  // Facebook Meta Pixel Virtual PageView Tracking
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && (window as any).fbq) {
        (window as any).fbq('track', 'PageView');
      }
    } catch (err) {
      console.error('Failed to track Facebook PageView:', err);
    }
  }, [currentPage, activeArticleSlug, activeStateSlug, activeCitySlug, activeDemoSlug]);

  // Dynamic Page Title & Meta Description Handler
  useEffect(() => {
    let title = 'Local Surge SEO - Surge SEO & Google Local 3-Pack Dominance';
    let description = 'Dominate the Google Local 3-Pack and organic search. Local Surge SEO delivers proven Surge SEO strategies, NAP citation synchronization, and contractor lead generation nationwide.';
    let ogImage = 'https://localsurgeseo.com/assets/og-home.png';

    if (currentPage === 'about') {
      title = 'About Our Mission - Local Surge SEO';
      description = 'Learn about Local Surge SEO\'s mission to empower local contractors, dentists, and service providers to dominate regional search results.';
      ogImage = 'https://localsurgeseo.com/assets/og-about.png';
    } else if (currentPage === 'why-us') {
      title = 'Why Choose Local Surge SEO - Direct Search Mappings';
      description = 'Discover the Local Surge SEO advantage: direct communication, rapid schema deployments, and transparent results without bloated developer fees.';
      ogImage = 'https://localsurgeseo.com/assets/og-why-us.png';
    } else if (currentPage === 'local-seo') {
      title = 'Local SEO Optimization Services - Google Maps Mappings';
      description = 'Elevate your business prominence on Google Maps. We optimize Business Profiles, sync directory citations, and deploy professional local schema.';
      ogImage = 'https://localsurgeseo.com/assets/og-local-seo.png';
    } else if (currentPage === 'pricing') {
      title = 'Local SEO Plans & Pricing Packages for Contractors - Local Surge SEO';
      description = 'Explore straightforward local SEO plans and contractor pricing packages. Contract-free monthly SEO signal boosters with Google Map Pack rankings and transparent ROI.';
      ogImage = 'https://localsurgeseo.com/assets/og-pricing.png';
    } else if (currentPage === 'seo-tool') {
      title = 'Free Local SEO Audit Tool | Instant Local SEO Checkup, Scan & Agency Report';
      description = 'Run a 100% free local SEO audit and instant local SEO checkup in 60 seconds. Scan Google Business Profile signals, Local 3-Pack gaps, NAP citations, schema, and white-label local SEO audit reports for agencies.';
      ogImage = 'https://localsurgeseo.com/assets/og-seo-tool.png';
    } else if (currentPage === 'contact') {
      title = 'Contact Team Office - Local Surge SEO';
      description = 'Get in touch with Local Surge SEO. Schedule a free optimization brief with our field strategist to unlock neighborhood keyword opportunities.';
      ogImage = 'https://localsurgeseo.com/assets/og-contact.png';
    } else if (currentPage === 'admin') {
      title = 'Admin Lead Dashboard - Local Surge SEO';
      description = 'Secure lead management and administrative tools for Local Surge campaigns.';
    } else if (currentPage === 'ai-frontdesk-dashboard') {
      title = 'AI FrontDesk Dashboard - Local Surge SEO';
      description = 'Manage your AI FrontDesk chatbot appearance, lead delivery, analytics, and $5/month subscription.';
    } else if (currentPage === 'site-map') {
      title = 'Directory Sitemap - Local Surge SEO';
      description = 'Browse our directory of state and city-specific local SEO analysis maps.';
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'california') {
      title = 'California Local Search Behavior & Small Business SEO Strategy - Local Surge';
      description = 'Explore California consumer search habits, web adoption percentages, and the strategic SEO playbooks required to dominate Google Maps.';
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'los-angeles-seo') {
      title = 'Los Angeles Local SEO Strategy & Consumer Search Behavior Study - Local Surge';
      description = 'Empirical study on how 9.86M Los Angeles consumers search and choose local businesses, and the playbook required to rank in the Google Local 3-Pack.';
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'locations-index') {
      title = 'U.S. Local Search Markets & Consumer Behavior Directory - Local Surge SEO';
      description = 'Explore interactive maps, consumer web utilization studies, and local business SEO strategies across U.S. states and districts.';
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'locations-state' && activeStateSlug) {
      const stateObj = getStateBySlug(activeStateSlug);
      const stName = stateObj ? stateObj.name : activeStateSlug;
      title = `${stName} Local Search Behavior & Small Business SEO Guide - Local Surge`;
      description = stateObj?.heroSubheadline || `Empirical local consumer research and SEO blueprints for ${stName} local businesses.`;
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'locations-district' && activeCitySlug) {
      const distObj = getDistrictBySlug(activeCitySlug);
      const dName = distObj ? distObj.name : activeCitySlug;
      const stName = distObj ? distObj.stateName : '';
      title = `${dName}, ${stName} Local SEO Strategy & Consumer Search Study - Local Surge`;
      description = distObj?.heroSubheadline || `In-depth empirical consumer search study and Google Map Pack ranking strategy for ${dName}.`;
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'blog') {
      title = 'Local Marketing Insights Blog - Local Surge SEO';
      description = 'Read expert guides and actionable strategies on local search, generative engine optimization (GEO), and ranking in the AI search era.';
      ogImage = 'https://localsurgeseo.com/assets/og-blog.png';
    } else if (currentPage === 'state-seo' && activeStateSlug) {
      const stateName = activeStateSlug.charAt(0).toUpperCase() + activeStateSlug.slice(1);
      title = activeStateSlug === 'florida'
        ? 'Florida Local SEO Services & Rankings Directory - Local Surge SEO'
        : `${stateName} Local SEO Directory - Local Surge SEO`;
      description = activeStateSlug === 'florida'
        ? 'Florida local SEO services and contractor ranking directory. Dominate Google Local 3-Pack and map rankings across Miami, Orlando, and Tampa.'
        : `Analyze local search performance and citation compliance metrics for service area businesses throughout the state of ${stateName}.`;
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'city-seo' && activeStateSlug && activeCitySlug) {
      const cityObj = CITY_DIRECTORY[activeCitySlug];
      if (cityObj) {
        const cleanCity = cityObj.name.replace(/\s+SEO$/i, '');
        title = cityObj.customTitle || `${cleanCity}, ${cityObj.stateName} Local SEO Rankings - Local Surge`;
        description = cityObj.customDescription || cityObj.intro;
      } else {
        const stateName = activeStateSlug.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
        const cityName = activeCitySlug.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
        title = `${cityName}, ${stateName} Local SEO Rankings - Local Surge`;
        description = `Local maps optimization, search volumes, and competitor density listings in ${cityName}, ${stateName} for neighborhood contractors and practices.`;
      }
      ogImage = 'https://localsurgeseo.com/assets/og-directory.png';
    } else if (currentPage === 'demo') {
      const demoTitles: Record<string, { title: string; desc: string }> = {
        'contractor-surge': {
          title: 'Apex Pro Contractor Services - Single-Page SEO Demo',
          desc: 'High-performance single-page contractor website blueprint designed for Google Local 3-Pack domination and emergency call conversions.'
        },
        'dental-surge': {
          title: 'Harbor View Dental Care - Single-Page Practice Demo',
          desc: 'Interactive local SEO blueprint for dental clinics and healthcare practices. Optimized for high-intent patient appointments.'
        },
        'legal-surge': {
          title: 'Vanguard Regional Legal Group - Law Practice SEO Demo',
          desc: 'Interactive local SEO showcase for regional law firms and attorneys. Built for premium client intake and top search rankings.'
        }
      };
      const info = (activeDemoSlug && demoTitles[activeDemoSlug]) || {
        title: `${(activeDemoSlug || 'Local Business').split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')} - Single-Page Demo`,
        desc: 'Explore our high-converting, mobile-first single page website demo built for local service businesses.'
      };
      title = `${info.title} - Local Surge SEO`;
      description = info.desc;
      ogImage = 'https://localsurgeseo.com/assets/og-home.png';
    } else if (currentPage === '404') {
      title = '404 - Page Not Found | Local Surge SEO';
      description = 'The page you are looking for might have been removed, had its name changed, or is temporarily unavailable. Explore our popular local SEO tools, pricing packages, and location guides.';
      ogImage = 'https://localsurgeseo.com/assets/og-home.png';
    }

    if (currentPage === 'blog' && activeArticleSlug) {
      const post = BLOG_METADATA.find(p => p.slug === activeArticleSlug);
      if (post) {
        title = `${post.title} | Local Surge Insights`;
        description = post.description;
        ogImage = post.image
          ? (post.image.startsWith('http') ? post.image : `https://localsurgeseo.com${post.image}`)
          : 'https://localsurgeseo.com/assets/og-blog.png';
      }
    }

    // Set document title
    document.title = title;

    // Set meta description
    let metaDesc = document.querySelector('meta[name="description"]');
    if (!metaDesc) {
      metaDesc = document.createElement('meta');
      metaDesc.setAttribute('name', 'description');
      document.head.appendChild(metaDesc);
    }
    metaDesc.setAttribute('content', description);

    // Set dynamic canonical link for SEO crawler routing validation
    const baseSiteUrl = 'https://localsurgeseo.com';
    const cleanPath = window.location.pathname.replace(/\/+$/, '') || '/';
    const canonicalUrl = `${baseSiteUrl}${cleanPath}`;

    document.documentElement.lang = 'en-US';

    let canonicalLink = document.querySelector('link[rel="canonical"]');
    if (!canonicalLink) {
      canonicalLink = document.createElement('link');
      canonicalLink.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.setAttribute('href', canonicalUrl);

    // Set dynamic hreflang alternate links (en-US self-referencing and x-default fallback)
    const setHreflangTag = (lang: string, href: string) => {
      let tag = document.querySelector(`link[rel="alternate"][hreflang="${lang}"]`);
      if (!tag) {
        tag = document.createElement('link');
        tag.setAttribute('rel', 'alternate');
        tag.setAttribute('hreflang', lang);
        document.head.appendChild(tag);
      }
      tag.setAttribute('href', href);
    };

    setHreflangTag('en-US', canonicalUrl);
    setHreflangTag('x-default', canonicalUrl);

    // Set Open Graph tags dynamically
    const setOgTag = (property: string, content: string) => {
      let tag = document.querySelector(`meta[property="${property}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('property', property);
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', content);
    };

    // Set Twitter tags dynamically
    const setTwitterTag = (name: string, content: string) => {
      let tag = document.querySelector(`meta[name="${name}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('name', name);
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', content);
    };

    const imageAlt = `${title} social preview card detailing service features and call-to-action details.`;

    setOgTag('og:title', title);
    setOgTag('og:description', description);
    setOgTag('og:url', canonicalUrl);
    setOgTag('og:type', 'website');
    setOgTag('og:image', ogImage);
    setOgTag('og:image:width', '1200');
    setOgTag('og:image:height', '630');
    setOgTag('og:image:alt', imageAlt);

    setTwitterTag('twitter:card', 'summary_large_image');
    setTwitterTag('twitter:site', '@localsurgeseo');
    setTwitterTag('twitter:creator', '@localsurgeseo');
    setTwitterTag('twitter:title', title);
    setTwitterTag('twitter:description', description);
    setTwitterTag('twitter:image', ogImage);
    setTwitterTag('twitter:image:alt', imageAlt);

    // Google Analytics 4 (GA4) Virtual SPA Pageview Tracking
    trackPageView(cleanPath, title);
  }, [currentPage, activeArticleSlug, activeStateSlug, activeCitySlug]);

  // Onboarding Wizard controls
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [preselectedPlan, setPreselectedPlan] = useState<Plan | null>(null);
  const [selectedPricingPlanId, setSelectedPricingPlanId] = useState<string>('single-page');

  // WebMCP AI Agent Runtime & Consent Modal controls
  const [isMcpConsentOpen, setIsMcpConsentOpen] = useState(false);
  const [activeMcpTool, setActiveMcpTool] = useState<WebMcpTool | null>(null);
  const [activeMcpParams, setActiveMcpParams] = useState<Record<string, any> | null>(null);
  const [isMcpExecuting, setIsMcpExecuting] = useState(false);
  const [isAiAgentFilled, setIsAiAgentFilled] = useState(false);

  useEffect(() => {
    initWebMcpRuntime((tool, params) => {
      setActiveMcpTool(tool);
      setActiveMcpParams(params);
      setIsMcpConsentOpen(true);
    });

    const handleAgentInvoked = (e: CustomEvent) => {
      const { toolName } = e.detail || {};
      if (toolName === 'contact_form' || toolName === 'submit_onboarding_lead') {
        setIsAiAgentFilled(true);
      }
      const targetForm = document.querySelector(`form[toolname="${toolName}"]`) || document.querySelector(`[toolname="${toolName}"]`);
      if (targetForm) {
        const autoSubmit = targetForm.getAttribute('toolautosubmit');
        if (autoSubmit === 'false') {
          targetForm.classList.add('tool-submit-active');
        } else {
          targetForm.classList.add('tool-form-active');
          setTimeout(() => targetForm.classList.remove('tool-form-active'), 3000);
        }
      }
    };

    window.addEventListener('agentInvoked', handleAgentInvoked as EventListener);
    return () => {
      window.removeEventListener('agentInvoked', handleAgentInvoked as EventListener);
    };
  }, []);

  const handleApproveMcpAction = async () => {
    if (!activeMcpTool || !activeMcpParams) return;
    setIsMcpExecuting(true);
    try {
      const result = await executeWebMcpTool(activeMcpTool, activeMcpParams);
      if (result && result.success) {
        if (activeMcpTool.name === 'audit_local_seo') {
          const urlToAnalyze = activeMcpParams.url || 'https://localsurgeseo.com';
          handleAnalyzeFromHome(urlToAnalyze);
        } else if (activeMcpTool.name === 'submit_onboarding_lead') {
          handleOpenOnboarding(null);
        }
      }
    } catch (err) {
      console.error('WebMCP execution error:', err);
    } finally {
      setIsMcpExecuting(false);
      setIsMcpConsentOpen(false);
    }
  };

  // SEO Tool states
  const [toolUrl, setToolUrl] = useState('');
  const [toolNiche, setToolNiche] = useState('Plumbing & Rooter');
  const [toolLocation, setToolLocation] = useState('San Jose, CA');
  const [toolLoading, setToolLoading] = useState(false);
  const [toolResult, setToolResult] = useState<SEOAuditResult | null>(null);
  const [scannedCityDirectories, setScannedCityDirectories] = useState<{ name: string, rating: number, status: string }[]>([]);

  // Homepage redirect & auto-analyze state
  const [homePrefilledUrl, setHomePrefilledUrl] = useState('');
  const [homeAutoAnalyze, setHomeAutoAnalyze] = useState(false);

  const handleAnalyzeFromHome = (url: string) => {
    setHomePrefilledUrl(url);
    setHomeAutoAnalyze(true);
    setCurrentPage('seo-tool');
  };

  const handleNavigateToLocation = (targetPath: string) => {
    const route = getPageFromPath(targetPath);
    setCurrentPage(route.page);
    setActiveStateSlug(route.stateSlug);
    setActiveCitySlug(route.citySlug);
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  // Simple Contact form states
  const [cntFirstName, setCntFirstName] = useState('');
  const [cntLastName, setCntLastName] = useState('');
  const cntName = `${cntFirstName.trim()} ${cntLastName.trim()}`.trim();
  const [cntEmail, setCntEmail] = useState('');
  const [cntPhone, setCntPhone] = useState('');
  const [cntOwnsBusiness, setCntOwnsBusiness] = useState<'' | 'yes' | 'no'>('');
  const [cntBusinessName, setCntBusinessName] = useState('');
  const [cntBusinessType, setCntBusinessType] = useState('');
  const [cntHasWebsite, setCntHasWebsite] = useState<'' | 'yes' | 'no'>('');
  const [cntWebsiteUrl, setCntWebsiteUrl] = useState('');
  const [cntConsentCall, setCntConsentCall] = useState(false);
  const [cntConsentSms, setCntConsentSms] = useState(false);
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactError, setContactError] = useState('');
  const [cntMessage, setCntMessage] = useState('');
  const [cntSubject, setCntSubject] = useState('');
  const [cntPlan, setCntPlan] = useState('');
  const [contactSuccess, setContactSuccess] = useState(false);
  const [shouldBlinkNameInput, setShouldBlinkNameInput] = useState(false);

  // Track previous page to manage pre-selecting "Preferred Growth Tier" in contact form
  const prevPageRef = useRef<Page>('home');

  useEffect(() => {
    if (currentPage === 'contact') {
      if (prevPageRef.current === 'pricing' && selectedPricingPlanId) {
        // If navigating from pricing, pre-select the currently selected pricing tier ID
        setCntPlan(selectedPricingPlanId);
      }
    }
    // Update the ref after assessing the transition
    prevPageRef.current = currentPage;
  }, [currentPage, selectedPricingPlanId]);

  const [pdfTemplates, setPdfTemplates] = useState<any>(null);

  const fetchPdfTemplates = async () => {
    try {
      const response = await fetch('/api/pdf-templates');
      if (response.ok) {
        const data = await response.json();
        setPdfTemplates(data);
      }
    } catch (err) {
      console.error('Error fetching PDF templates:', err);
    }
  };

  // Fetch templates on mount
  useEffect(() => {
    fetchPdfTemplates();
  }, []);

  // Fetch leads conditionally when admin is logged in
  useEffect(() => {
    if (isAdminLoggedIn) {
      fetchLeads();
    }
  }, [isAdminLoggedIn]);

  const fetchLeads = async () => {
    setLoadingLeads(true);
    try {
      const token = sessionStorage.getItem('adminToken') || '';
      const response = await fetch('/api/leads', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        const data = await response.json();
        setLeads(data);
      }
    } catch (err) {
      console.error('Error fetching leads:', err);
    } finally {
      setLoadingLeads(false);
    }
  };

  const handleOpenOnboarding = (plan: Plan | null = null) => {
    if (plan) {
      handleSelectPlanAndNavigate(plan.id);
    } else {
      handleSelectPlanAndNavigate('single-page');
    }
  };

  const handleGetFreeStrategy = () => {
    setCurrentPage('pricing');
    setSelectedPricingPlanId('single-page');
    const freePlan = PLANS.find(p => p.id === 'single-page') || null;
    setPreselectedPlan(freePlan);
  };

  const handleLeadSubmitted = (newLead: Lead) => {
    // Refresh admin dashboard leads if logged in
    if (isAdminLoggedIn) {
      fetchLeads();
    }
    // Auto-navigate to home page to reveal dashboard results if requested,
    // but the OnboardingWizard will handle success rendering internally

    // Facebook Meta Pixel Lead Tracking
    try {
      if (typeof window !== 'undefined' && (window as any).fbq) {
        const planId = newLead.input.planId;
        const planName = newLead.input.planName;
        let value = 0;
        if (planId === 'starter') value = 999;
        else if (planId === 'premium') value = 1999;

        (window as any).fbq('track', 'Lead', {
          content_name: planName || 'Onboarding Wizard Lead',
          content_category: 'Onboarding Wizard',
          value: value,
          currency: 'USD'
        });
      }
    } catch (err) {
      console.error('Failed to track Facebook Lead event:', err);
    }
  };

  // Run SEO Audit Tool
  const runSeoToolAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toolUrl.trim()) return;

    setToolLoading(true);
    setToolResult(null);

    try {
      const response = await fetch('/api/seo-tool/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: toolUrl,
          niche: toolNiche,
          location: toolLocation
        })
      });

      if (response.ok) {
        const data = await response.json();
        setToolResult(data);

        // Populate beautiful local directories listing simulating competitive footprint
        const sampleCompetitors = [
          { name: `${toolNiche} Experts ${toolLocation.split(',')[0]}`, rating: 4.8, status: 'Top Rated • 142 Reviews' },
          { name: `Reliable ${toolNiche.split(' ')[0]} Specialist`, rating: 4.5, status: 'Standard • 42 Reviews' },
          { name: `All-Star Local ${toolNiche.split('&')[0]} Inc.`, rating: 4.2, status: 'Under-optimized • 19 Reviews' },
        ];
        setScannedCityDirectories(sampleCompetitors);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setToolLoading(false);
    }
  };

  const handleGeneratePDF = async (planId: string, name: string, email: string): Promise<string> => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    // Primary Colors
    const pTeal = [18, 62, 53];    // #123e35
    const aOrange = [188, 95, 64]; // #bc5f40
    const nDark = [26, 28, 26];    // #1a1c1a
    const nLight = [136, 139, 136]; // #888b88

    // Header Banner
    doc.setFillColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.rect(0, 0, 210, 38, 'F');

    // Title
    doc.setTextColor(255, 255, 255);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('LOCAL SURGE SEO', 15, 15);

    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('High-Performance Web Design & Local SEO Suite', 15, 22);
    doc.text('https://localsurgeseo.com | contact@localsurgeseo.com', 15, 27);

    // Accent Line
    doc.setFillColor(aOrange[0], aOrange[1], aOrange[2]);
    doc.rect(0, 35, 210, 3, 'F');

    // Metadata Row
    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFontSize(14);
    doc.setFont('Helvetica', 'bold');
    doc.text('OFFICIAL GROWTH STRATEGY BRIEF', 15, 52);

    doc.setFontSize(9);
    doc.setFont('Helvetica', 'normal');
    doc.setTextColor(nLight[0], nLight[1], nLight[2]);
    const refCode = `LSS-${(planId || 'CUSTOM').toUpperCase()}-${Math.floor(100000 + Math.random() * 900000)}`;
    doc.text(`Doc Reference: ${refCode}`, 15, 58);
    doc.text(`Generated On: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`, 15, 14); // wait let's use 63
    doc.text(`Generated On: ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`, 15, 63);

    // Client Panel
    doc.setFillColor(247, 246, 242);
    doc.rect(15, 68, 180, 22, 'F');
    doc.setDrawColor(223, 222, 212);
    doc.rect(15, 68, 180, 22, 'D');

    doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.setFont('Helvetica', 'bold');
    doc.text('PREPARED FOR:', 19, 73);
    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Client Contact Name: ${name}`, 19, 78);
    doc.text(`Contact Email Address: ${email}`, 19, 83);

    // Plan-specific info lookup
    let planTitle = '';
    let planPrice = '';
    let estTimeline = '';
    let deliverables: string[] = [];
    let actions: string[] = [];

    const templateConfig = pdfTemplates ? pdfTemplates[planId] : null;

    if (planId === 'single-page') {
      planTitle = 'Single-Page Blast (Free Plan)';
      planPrice = '$0 / Free Promotion';
      estTimeline = templateConfig?.timeline || '2 - 3 Business Days to Live Sandbox';
      deliverables = templateConfig?.deliverables || [
        'Single-Page Website Design: Custom design tailored to your brand identity.',
        'Full Cross-Device Responsiveness: Optimized layout for both mobile and desktop viewing.',
        'Comprehensive Structure: Includes a Header, Footer, and 10 distinct body content components.',
        'Ultra-Fast Secure Cloud Hosting: High-performance hosting included at no extra cost.',
        'Secure SSL Configuration: Full SSL certificate setup for data security and trust.',
        'LocalSurge SEO Branding: Your brand logo integrated within the LocalSurge SEO domain.',
        'Single-Page Schema Markup: Technical SEO schema implementation to improve search visibility.',
        'Note: Domain name registration is not included in this plan.'
      ];
      actions = templateConfig?.actions || [
        'Submit Business Brief: Provide a short description of your business and services.',
        'Define Visual Identity: Share preferred website theming and color palettes.',
        'Provide Contact Details: Submit your official business address and phone number.',
        'Social Media Links: List URLs for any existing social media profiles.',
        'Asset Collection: Share a list or folder of images to be included in the design.',
        'Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.',
        'Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization.'
      ];
    } else if (planId === 'starter') {
      planTitle = 'Starter Boost Plan';
      planPrice = '$999 / month';
      estTimeline = templateConfig?.timeline || '1 - 2 Weeks Core Onboarding & Sync';
      deliverables = templateConfig?.deliverables || [
        'Multi-Page Website Design: Up to 10 custom pages (Home, About, Services, Contact, Blog/News).',
        'Advanced Responsiveness: Pixel-perfect optimization for mobile, tablet, and desktop.',
        'Expanded Content Structure: Includes Header, Footer, and up to 20 dynamic body components across all pages.',
        'Priority Cloud Hosting: Ultra-fast secure hosting with prioritized server resources.',
        'Premium SSL & Security: Advanced SSL configuration with daily security scans.',
        'Local SEO Optimization: Full LocalSurge SEO integration with Google Business Profile setup assistance.',
        'Multi-Page Schema Markup: Advanced schema for organization, local business, and article types.',
        'Basic Content Writing: Up to 500 words of SEO-optimized copy per page.',
      ];
      actions = templateConfig?.actions || [
        'Detailed Business Brief: Comprehensive overview of services, target audience, and unique value proposition.',
        'Content Strategy: Provide draft text for all pages or request our copywriting service.',
        'Visual Identity Package: High-resolution logos, brand guidelines, and preferred color palettes.',
        'Local Business Data: Official address, phone number, hours of operation, and service areas.',
        'Social Media Audit: List of active social profiles and preferred cross-linking strategy.',
        'Media Assets: Curated list of high-quality images or authorization to use stock photography.',
        'Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.',
        'Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization.'
      ];
    } else if (planId === 'premium') {
      planTitle = 'Premium Surge Plan';
      planPrice = '$1,999 / month';
      estTimeline = templateConfig?.timeline || 'Weekly Milestones & Priority Direct Account Management';
      deliverables = templateConfig?.deliverables || [
        'Conversion-Focused Design: Unlimited pages optimized specifically for lead generation and sales.',
        'Interactive Elements: Integration of contact forms, live chat, and booking/appointment schedulers.',
        'Deep Content Architecture: Unlimited body components, including testimonials, case studies, and FAQ sections.',
        'Enterprise Cloud Hosting: High-availability hosting with CDN (Content Delivery Network) for global speed.',
        'Advanced Security Suite: SSL, WAF (Web Application Firewall), and malware protection.',
        'Full LocalSurge SEO Suite: Competitor analysis, keyword research, and monthly ranking reports.',
        'Advanced Schema & Rich Snippets: Implementation of Product, Review, and Event schema for rich search results.',
        'Analytics & Tracking: Full setup of Google Analytics 4, Search Console, and conversion tracking pixels.',
        'Brand Logo & Identity: Custom logo design and brand kit included.',
        'Monthly Strategy Alignment calls and priority workflow status'
      ];
      actions = templateConfig?.actions || [
        'Detailed Business Brief: Comprehensive overview of services, target audience, and unique value proposition.',
        'Content Strategy: Provide draft text for all pages or request our copywriting service.',
        'Visual Identity Package: High-resolution logos, brand guidelines, and preferred color palettes.',
        'Local Business Data: Official address, phone number, hours of operation, and service areas.',
        'Social Media Audit: List of active social profiles and preferred cross-linking strategy.',
        'Media Assets: Curated list of high-quality images or authorization to use stock photography.',
        'Domain Access: Share domain name login credentials (if you already own one) or confirm you need guidance.',
        'Review Mockup: Once details are received, we will connect within 24 hours with a sample mockup for finalization.',
        'Identify main point-of-contact for monthly collaboration briefings.',
        'Establish direct integration links for Google Search Console (GSC) and analytics.',
        'Publish optimized initial geo-targeted campaign outline for content approval.'
      ];
    } else {
      planTitle = 'Custom Configuration / Enterprise Setup';
      planPrice = 'Bespoke Quote Pending Custom Formulation';
      estTimeline = templateConfig?.timeline || 'Bespoke Schedule Based on requirements';
      deliverables = templateConfig?.deliverables || [
        'Finalize scope and next steps immediately after the initial call.'
      ];
      actions = templateConfig?.actions || [
        'Conduct priority 1-on-1 strategy meeting with local search director.',
        'Submit Business Brief: Provide a short description of your business and services.',
        'Define Visual Identity: Share preferred website theming and color palettes.',
        'Provide Contact Details: Submit your official business address and phone number.',
        'Social Media Links: List URLs for any existing social media profiles.',
        'Map out expansion cities, operational zip codes, and priority locations.',
        'Draft a formal, custom full-stack Scope of Work (SOW).'
      ];
    }

    // Growth Plan Header
    doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('CHOSEN GROWTH BLUEPRINT SUMMARY', 15, 98);

    doc.setFillColor(239, 244, 241); // brand light green tint
    doc.rect(15, 102, 180, 16, 'F');
    doc.rect(15, 102, 180, 16, 'D');

    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`Growth Tier: ${planTitle}`, 19, 108);
    doc.text(`Subscription: ${planPrice}`, 19, 113);
    doc.text(`Timeline: ${estTimeline}`, 110, 108);

    // Deliverables List
    doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('DELIVERABLES AND SERVICES INCLUDED WITH PLAN:', 15, 126);

    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(9.5);
    let y = 132;
    deliverables.forEach((item) => {
      // Small bullet
      doc.setFillColor(aOrange[0], aOrange[1], aOrange[2]);
      doc.circle(18, y - 1.2, 1, 'F');

      // Text
      doc.text(item, 23, y);
      y += 6.5;
    });

    // Next actions & Timeline
    y += 3;
    doc.setTextColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('IMMEDIATE ONBOARDING TIMELINE & NEXT ACTIONS:', 15, y);

    doc.setTextColor(nDark[0], nDark[1], nDark[2]);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(9.5);
    y += 6;
    actions.forEach((item, index) => {
      // Step Number
      doc.setTextColor(aOrange[0], aOrange[1], aOrange[2]);
      doc.setFont('Helvetica', 'bold');
      doc.text(`${index + 1}.`, 15, y);

      // Text block wrapped
      doc.setTextColor(nDark[0], nDark[1], nDark[2]);
      doc.setFont('Helvetica', 'normal');
      const lines = doc.splitTextToSize(item, 170);
      doc.text(lines, 23, y);
      y += (lines.length * 5) + 1.5;
    });

    // Footer Block
    doc.setFillColor(pTeal[0], pTeal[1], pTeal[2]);
    doc.rect(0, 282, 210, 15, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('Local Surge SEO is powered by verified regional data science. Our engineers have been alerted of your brief.', 15, 289);
    doc.text('Page 1 of 1', 185, 289);

    // Save filename
    doc.save(`Local_Surge_SEO_${planTitle.replace(/[^a-zA-Z0-9]/g, '_')}_Strategy.pdf`);

    // Track PDF Strategy Brief Download in Google Analytics
    trackPdfDownload({
      planName: planTitle,
      reportType: 'onboarding_strategy_brief'
    });

    // Output base64 dataURI string and return the raw base64 segment
    const dataUri = doc.output('datauristring');
    return dataUri.split(',')[1] || '';
  };

  const handleSelectPlanAndNavigate = (planId: string) => {
    setCntPlan(planId);
    setSelectedPricingPlanId(planId);
    setCurrentPage('contact');
    setShouldBlinkNameInput(true);

    if (planId === 'single-page') {
      setCntSubject('Inquiry: Single-Page Blast (Free)');
      setCntMessage('Hello Local Surge Team, I would like to lock in my free Single-Page Blast storefront website and start my localized SEO setup.');
    } else if (planId === 'starter') {
      setCntSubject('Inquiry: Starter Boost ($999/mo)');
      setCntMessage('Hello Local Surge Team, I want to subscribe to the Starter Boost plan to synchronize my Google Business Profile and capture neighborhood search intent.');
    } else if (planId === 'premium') {
      setCntSubject('Inquiry: Premium Surge ($1999/mo)');
      setCntMessage('Hello Local Surge Team, I want to secure the Premium Surge local domination package to crush our local competition and build a content authority campaign.');
    } else if (planId === 'custom') {
      setCntSubject('Inquiry: Custom Configuration');
      setCntMessage('Hello Local Surge Team, I am interested in building a tailored enterprise or multi-city local SEO package.');
    }

    // Track Pricing Plan Selection in GA4
    const selectedPlan = PLANS.find(p => p.id === planId);
    trackPlanSelection(
      planId, 
      selectedPlan?.name || (planId === 'custom' ? 'Custom Enterprise' : planId), 
      selectedPlan ? `$${selectedPlan.price}/mo` : undefined
    );

    setTimeout(() => {
      const element = document.getElementById('manual-inquiry-container');
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const inputElement = document.getElementById('cnt-full-name-input') as HTMLInputElement | null;
      if (inputElement) {
        inputElement.focus();
      }
    }, 150);

    // Stop blinking after 3 seconds
    setTimeout(() => {
      setShouldBlinkNameInput(false);
    }, 3000);
  };

  // Manual prefilled navigate from pricing custom links
  const handlePricingPrefillContact = (planName: string) => {
    handleSelectPlanAndNavigate('custom');
  };

  const handleContactOfficeClick = () => {
    setCurrentPage('contact');
    setTimeout(() => {
      const element = document.getElementById('manual-inquiry-container');
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 100);
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (contactSubmitting) return;
    setContactError('');

    if (!cntEmail.trim() || !cntFirstName.trim() || !cntLastName.trim()) {
      setContactError('Please enter your first name, last name and email address.');
      return;
    }
    const phoneDigits = cntPhone.replace(/\D/g, '');
    if (cntPhone.trim() && (phoneDigits.length < 7 || phoneDigits.length > 15)) {
      setContactError('Please enter a valid phone number (including area code).');
      return;
    }
    if ((cntConsentCall || cntConsentSms) && !phoneDigits) {
      setContactError('Please add your phone number so we can call or text you back.');
      return;
    }
    if (cntOwnsBusiness === 'yes' && !cntBusinessType.trim()) {
      setContactError('Please tell us what type of business you run.');
      return;
    }
    if (cntHasWebsite === 'yes' && !cntWebsiteUrl.trim()) {
      setContactError('Please add your website URL.');
      return;
    }

    const selectedPlanId = cntPlan || 'custom';
    const plan = PLANS.find(p => p.id === selectedPlanId);

    // Lightweight attribution so we can see which channels actually bring leads
    let attribution: Record<string, string> = {};
    try {
      const params = new URLSearchParams(window.location.search);
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'].forEach(k => {
        const v = params.get(k);
        if (v) attribution[k] = v.slice(0, 200);
      });
      if (document.referrer) attribution.referrer = document.referrer.slice(0, 300);
      attribution.landing_path = window.location.pathname.slice(0, 200);
    } catch { /* non-critical */ }

    const contactLead = {
      planId: selectedPlanId,
      firstName: cntFirstName.trim(),
      lastName: cntLastName.trim(),
      contactName: cntName,
      businessName: cntOwnsBusiness === 'yes' && cntBusinessName.trim() ? cntBusinessName.trim() : '',
      email: cntEmail.trim(),
      phone: cntPhone.trim(),
      ownsBusiness: cntOwnsBusiness === '' ? null : cntOwnsBusiness === 'yes',
      businessType: cntOwnsBusiness === 'yes' ? cntBusinessType.trim() : '',
      hasWebsite: cntHasWebsite === '' ? null : cntHasWebsite === 'yes',
      website: cntHasWebsite === 'yes' ? cntWebsiteUrl.trim() : '',
      subject: cntSubject.trim(),
      message: cntMessage.trim(),
      consentEmail: true,
      consentCall: cntConsentCall,
      consentSms: cntConsentSms,
      attribution,
      deviceHint: {
        uaMobile: (navigator as any).userAgentData?.mobile ?? null,
        maxTouchPoints: navigator.maxTouchPoints || 0
      }
    };

    setContactSubmitting(true);
    try {
      const response = await fetch('/api/leads/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(contactLead)
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setContactError(data.error || 'We could not submit your request. Please try again or email contact@localsurgeseo.com.');
        return;
      }
    } catch (err) {
      console.error(err);
      setContactError('Network error — please check your connection and try again, or email contact@localsurgeseo.com.');
      return;
    } finally {
      setContactSubmitting(false);
    }

    // Saved successfully — now show confirmation and generate the PDF brief
    setContactSuccess(true);
    handleGeneratePDF(selectedPlanId, cntName, cntEmail).catch(err => console.warn('PDF generation failed:', err));
    if (isAdminLoggedIn) {
      fetchLeads();
    }

    // Google Analytics 4 (GA4) Lead and Contact Inquiry Tracking
    try {
      trackContactInquiry({
        planId: selectedPlanId,
        subject: cntSubject
      });
      trackLeadGeneration({
        planId: selectedPlanId,
        planName: plan?.name || 'Contact Form Inquiry',
        source: 'contact_form'
      });
    } catch (err) {
      console.warn('GA4 lead tracking error:', err);
    }

    // Facebook Meta Pixel Lead Tracking
    try {
      if (typeof window !== 'undefined' && (window as any).fbq) {
        let value = 0;
        if (selectedPlanId === 'starter') value = 999;
        else if (selectedPlanId === 'premium') value = 1999;

        (window as any).fbq('track', 'Lead', {
          content_name: plan?.name || 'Contact Form Inquiry',
          content_category: 'Contact Form',
          value: value,
          currency: 'USD'
        });
      }
    } catch (err) {
      console.error('Failed to track Facebook Lead event:', err);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f6f2] text-[#1a1c1a] flex flex-col font-sans select-none antialiased">
      {/* Accessibility Skip Link (WCAG 2.4.1) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-1/2 focus:-translate-x-1/2 focus:z-[9999] focus:px-5 focus:py-2.5 focus:bg-[#123e35] focus:text-[#faf9f6] focus:font-bold focus:text-xs focus:tracking-wide focus:rounded-full focus:shadow-xl focus:border focus:border-[#faf9f6]/20 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#bc5f40] focus:transition-transform focus:duration-200"
      >
        Skip to main content
      </a>

      {/* Search Engine Structured JSON-LD Markup */}
      <SchemaMarkup
        currentPage={currentPage}
        activeArticleSlug={activeArticleSlug}
        activeStateSlug={activeStateSlug}
        activeCitySlug={activeCitySlug}
        activeDemoSlug={activeDemoSlug}
        plans={PLANS}
      />

      {/* Dynamic Header */}
      <Header
        currentPage={currentPage}
        setCurrentPage={setCurrentPage}
        onOpenOnboarding={handleGetFreeStrategy}
      />

      {/* Main viewport */}
      <main id="main-content" tabIndex={-1} className="flex-grow outline-none">
        <Suspense fallback={<PageSkeleton />}>
          <AnimatePresence mode="wait">

          {/* HOME SCREEN */}
          {currentPage === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
              className="space-y-16 lg:space-y-24 pb-20"
            >
              {/* Hero Section */}
              <section id="hero-section" className="relative pt-16 pb-20 lg:pt-24 lg:pb-28 bg-[#faf9f6]/90 overflow-hidden border-b border-[#e6e4dc]">
                <div className="absolute inset-0 z-0 opacity-20">
                  <div className="absolute top-20 left-10 w-72 h-72 rounded-full bg-[#123e35]/5 blur-3xl" />
                  <div className="absolute bottom-10 right-20 w-96 h-96 rounded-full bg-[#bc5f40]/5 blur-3xl" />
                </div>

                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">

                    {/* Hero Left Content */}
                    <div className="lg:col-span-7 space-y-6 text-center lg:text-left">
                      <div className="flex flex-wrap gap-2 justify-center lg:justify-start items-center">
                        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded bg-[#123e35]/10 border border-[#123e35]/15 text-[#123e35] text-xs font-bold font-mono tracking-wide uppercase">
                          <Sparkles className="w-3.5 h-3.5" />
                          Next-Gen Local SEO Domination
                        </div>
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[#bc5f40]/10 border border-[#bc5f40]/20 text-[#bc5f40] text-[10px] font-bold font-mono uppercase">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#bc5f40] animate-pulse" />
                          Updated: {new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                        </div>
                      </div>
                      <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black font-display text-[#151716] tracking-tight leading-tight">
                        Dominate Your <br className="hidden sm:inline" />
                        <span className="text-[#bc5f40]">Local Market</span>
                      </h1>
                      <p className="text-sm sm:text-base text-[#4e524f] font-medium max-w-xl leading-relaxed">
                        As one of the best seo agencies, Local Surge SEO delivers tailored local seo services designed to dominate map packs and drive foot traffic. Helping 500+ local businesses scale their rankings in {new Date().getFullYear()}.
                      </p>

                      <div className="pt-4 flex flex-col sm:flex-row gap-4 justify-center lg:justify-start">
                        <MagneticButton
                          onClick={() => {
                            setCurrentPage('pricing');
                            setSelectedPricingPlanId('single-page');
                          }}
                          className="bg-[#123e35] hover:bg-[#185246] text-[#fbfaf8] text-sm font-bold px-7 py-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors active:scale-95 duration-200 shadow-sm"
                        >
                          Get Free Strategy
                          <ArrowRight className="w-4 h-4 text-white" />
                        </MagneticButton>
                        <a
                          href="/seo-tool"
                          onClick={(e) => {
                            e.preventDefault();
                            window.history.pushState(null, '', '/seo-tool');
                            setCurrentPage('seo-tool');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="bg-[#f4f3ef] hover:bg-[#e9e8e2] border border-[#dfded4] text-[#151716] text-sm font-bold px-7 py-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 duration-200 shadow-xs"
                        >
                          <Sparkles className="w-4 h-4 text-[#bc5f40]" />
                          Run Free SEO Audit
                        </a>
                      </div>
                    </div>

                    {/* Hero Right Widget Preview */}
                    <div className="lg:col-span-5 relative">
                      <Suspense fallback={
                        <div className="bg-white border border-[#dfded4] rounded-2xl p-6 sm:p-8 shadow-xs animate-pulse">
                          <div className="h-4 w-32 bg-[#dfded4] rounded mb-4"></div>
                          <div className="h-10 bg-[#f4f3ef] rounded-xl mb-4"></div>
                          <div className="h-12 bg-[#123e35]/20 rounded-xl"></div>
                        </div>
                      }>
                        <SeoHomeTool
                          onOpenOnboarding={() => setCurrentPage('contact')}
                          hideTitle={true}
                          isHomePage={true}
                          onAnalyzeFromHome={handleAnalyzeFromHome}
                        />
                      </Suspense>
                    </div>

                  </div>
                </div>
              </section>

              {/* Service Features Block */}
              <section id="services-block" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <div className="text-center max-w-3xl mx-auto space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">
                    How We Boost Your Reach
                  </h2>
                  <h3 className="text-3xl sm:text-4xl font-black font-display text-[#151716] tracking-tight leading-none">
                    Uncompromising Local SEO Execution
                  </h3>
                  <p className="text-[#4e524f] font-medium text-sm sm:text-base leading-relaxed">
                    We provide a comprehensive suite of digital SEO engines designed exclusively to elevate your local footprint and generate pre-onboarded buyer inquiries.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mt-12 sm:mt-16">
                  {/* Service 1 */}
                  <div className="bg-white border border-[#dfded4] shadow-sm rounded-2xl p-6.5 hover:border-[#123e35]/30 hover:shadow-md transition-all duration-300 group">
                    <div className="w-12 h-12 bg-[#123e35]/10 text-[#123e35] rounded-xl flex items-center justify-center mb-5 group-hover:scale-110 transition-transform">
                      <MapPin className="w-6 h-6 text-[#123e35]" />
                    </div>
                    <h4 className="font-extrabold text-lg text-[#151716] group-hover:text-[#bc5f40] transition-colors">
                      Google Maps & GBP Dominance
                    </h4>
                    <p className="text-xs sm:text-sm text-[#4e524f] leading-relaxed mt-3 font-medium">
                      Optimize your local listing to win more customers. We check your Name, Address, and Phone details, build local directories, and keep Google Business Profile active.
                    </p>
                  </div>

                  {/* Service 2 */}
                  <div className="bg-white border border-[#dfded4] shadow-sm rounded-2xl p-6.5 hover:border-[#123e35]/30 hover:shadow-md transition-all duration-300 group">
                    <div className="w-12 h-12 bg-[#123e35]/10 text-[#123e35] rounded-xl flex items-center justify-center mb-5 group-hover:scale-110 transition-transform">
                      <Globe className="w-6 h-6 text-[#123e35]" />
                    </div>
                    <h4 className="font-extrabold text-lg text-[#151716] group-hover:text-[#bc5f40] transition-colors">
                      Technical & On-Page Keyword Injectors
                    </h4>
                    <p className="text-xs sm:text-sm text-[#4e524f] leading-relaxed mt-3 font-medium">
                      Boost website speed, clean up title tags, and improve headers. Test your site with our{' '}
                      <a
                        href="/seo-tool"
                        onClick={(e) => {
                          e.preventDefault();
                          window.history.pushState(null, '', '/seo-tool');
                          setCurrentPage('seo-tool');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="text-[#123e35] font-bold underline decoration-[#123e35]/30 hover:text-[#bc5f40] transition-colors"
                      >
                        free local SEO audit tool
                      </a>{' '}
                      to inspect Core Web Vitals and structured data schema.
                    </p>
                  </div>

                  {/* Service 3 */}
                  <div className="bg-white border border-[#dfded4] shadow-sm rounded-2xl p-6.5 hover:border-[#123e35]/30 hover:shadow-md transition-all duration-300 group">
                    <div className="w-12 h-12 bg-[#123e35]/10 text-[#123e35] rounded-xl flex items-center justify-center mb-5 group-hover:scale-110 transition-transform">
                      <CheckSquare className="w-6 h-6 text-[#123e35]" />
                    </div>
                    <h4 className="font-extrabold text-lg text-[#151716] group-hover:text-[#bc5f40] transition-colors">
                      Authority Content & Strategy
                    </h4>
                    <p className="text-xs sm:text-sm text-[#4e524f] leading-relaxed mt-3 font-medium">
                      Connect with nearby customers using simple guides and reviews. We help you collect customer reviews and post helpful updates that make you the community expert.
                    </p>
                  </div>
                </div>
              </section>

              {/* Testimonials Slider */}
              <section id="testimonials-block" className="bg-[#faf9f6]/80 border-t border-b border-[#dfded4] py-16">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

                  {/* Trust Score Hub Badge Section */}
                  <div className="flex flex-col lg:flex-row items-center justify-between gap-6 p-6 sm:p-8 bg-white border border-[#dfded4] rounded-3xl mb-12 shadow-xs">
                    <div className="flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left">
                      {/* Google Review Score */}
                      <div className="space-y-1.5 sm:pr-6 sm:border-r border-[#dfded4]/80">
                        <div className="flex items-center justify-center sm:justify-start gap-2">
                          <span className="w-5 h-5 bg-red-100 text-red-500 rounded-full flex items-center justify-center text-[10px] font-black">G</span>
                          <span className="text-xs font-black font-display text-[#151716]">Google Reviews</span>
                        </div>
                        <div className="flex items-center gap-2 justify-center sm:justify-start">
                          <span className="text-2xl font-black text-[#151716]">4.9</span>
                          <div className="flex gap-0.5 text-[#bc5f40]">
                            {[...Array(5)].map((_, i) => <Star key={i} className="w-3.5 h-3.5 fill-[#bc5f40] text-[#bc5f40]" />)}
                          </div>
                        </div>
                        <p className="text-[10px] text-[#888b88] font-bold font-mono uppercase tracking-wider">Based on 48 Client Reviews</p>
                      </div>

                      {/* Trustpilot Score */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-center sm:justify-start gap-1.5">
                          <span className="text-emerald-500 text-sm">★</span>
                          <span className="text-xs font-black font-display text-[#151716]">Trustpilot</span>
                        </div>
                        <div className="flex items-center gap-2 justify-center sm:justify-start">
                          <span className="text-2xl font-black text-[#151716]">Excellent</span>
                          <div className="flex gap-0.5 text-emerald-500">
                            {[...Array(5)].map((_, i) => <span key={i} className="px-1.5 py-0.5 rounded bg-emerald-500 text-white text-[8px] font-black leading-none">★</span>)}
                          </div>
                        </div>
                        <p className="text-[10px] text-[#888b88] font-bold font-mono uppercase tracking-wider">TrustScore 4.8 out of 5</p>
                      </div>
                    </div>

                    {/* Trust status & Action */}
                    <div className="flex flex-col sm:flex-row items-center gap-4 w-full lg:w-auto justify-end">
                      <div className="text-right sm:text-right text-xs">
                        <p className="font-extrabold text-[#1a1c1a]">Active Credibility Audit</p>
                        <p className="text-[10px] text-[#bc5f40] font-bold font-mono uppercase mt-0.5">As of {new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
                      </div>
                      <button
                        onClick={() => {
                          setCurrentPage('contact');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="w-full sm:w-auto px-5 py-3 rounded-xl border border-[#dfded4] hover:border-[#123e35] text-xs font-bold text-[#4e524f] hover:text-[#123e35] hover:bg-[#faf9f6] transition-all cursor-pointer shadow-xs text-center"
                      >
                        Submit Case Review
                      </button>
                    </div>
                  </div>

                  <div className="text-center max-w-3xl mx-auto space-y-3 mb-10">
                    <h4 className="text-xs font-bold tracking-widest text-[#bc5f40] font-mono uppercase">Client Stories</h4>
                    <h3 className="text-2xl sm:text-3xl font-black font-display text-[#151716]">Proven organic surges in local neighborhood business</h3>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
                    {/* Testimonial 1 */}
                    <div className="bg-white border border-[#dfded4] p-6.5 rounded-2xl relative shadow-xs flex flex-col justify-between hover:border-[#bc5f40]/40 transition-colors">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex gap-1 text-[#bc5f40]">
                            {[...Array(5)].map((_, i) => <Star key={i} className="w-4 h-4 fill-[#bc5f40] text-[#bc5f40]" />)}
                          </div>
                          <span className="px-2 py-0.5 text-[8px] font-black uppercase font-mono tracking-wider bg-red-50 text-red-500 rounded border border-red-100 flex items-center gap-1">
                            <span className="w-1 h-1 rounded-full bg-red-500 animate-pulse" />
                            Google Review
                          </span>
                        </div>
                        <p className="text-sm text-[#1a1c1a] italic font-medium leading-relaxed">
                          "We were practically invisible on Google Maps in Denver. After setting up our GBP and local citation sync with Local Surge, our intake went from 4 organic inquiries a week to almost 20. It completely transformed our plumbing schedules!"
                        </p>
                      </div>
                      <div className="flex items-center gap-3 mt-6 pt-4 border-t border-[#f2f0ea]">
                        <div className="w-10 h-10 rounded bg-[#f7f6f2] font-display font-bold text-[#123e35] flex items-center justify-center text-xs border border-[#dfded4]">KR</div>
                        <div className="flex-grow">
                          <span className="block text-xs font-extrabold text-[#151716] leading-none">Kevin Reynolds</span>
                          <span className="block text-[10px] text-[#888b88] font-bold mt-1">Elite Plumbing Denver, Owner</span>
                        </div>
                        <span className="text-[9px] font-black font-mono bg-emerald-50 text-emerald-600 border border-emerald-100 rounded px-1.5 py-0.5">VERIFIED</span>
                      </div>
                    </div>

                    {/* Testimonial 2 */}
                    <div className="bg-white border border-[#dfded4] p-6.5 rounded-2xl relative shadow-xs flex flex-col justify-between hover:border-[#bc5f40]/40 transition-colors">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <div className="flex gap-1 text-[#bc5f40]">
                            {[...Array(5)].map((_, i) => <Star key={i} className="w-4 h-4 fill-[#bc5f40] text-[#bc5f40]" />)}
                          </div>
                          <span className="px-2 py-0.5 text-[8px] font-black uppercase font-mono tracking-wider bg-emerald-50 text-emerald-600 rounded border border-emerald-100 flex items-center gap-1">
                            <span className="w-1 h-1 rounded-full bg-emerald-500" />
                            Trustpilot
                          </span>
                        </div>
                        <p className="text-sm text-[#1a1c1a] italic font-medium leading-relaxed">
                          "They didn't push us into a complicated system or lock us into long-term contracts. The manual qualification call made us super comfortable, and they deployed our optimized homepage schema in just 3 days."
                        </p>
                      </div>
                      <div className="flex items-center gap-3 mt-6 pt-4 border-t border-[#f2f0ea]">
                        <div className="w-10 h-10 rounded bg-[#f7f6f2] font-display font-bold text-[#123e35] flex items-center justify-center text-xs border border-[#dfded4]">SK</div>
                        <div className="flex-grow">
                          <span className="block text-xs font-extrabold text-[#151716] leading-none">Dr. Sarah Kim</span>
                          <span className="block text-[10px] text-[#888b88] font-bold mt-1">Luminate Dental Care, Lead Dentist</span>
                        </div>
                        <span className="text-[9px] font-black font-mono bg-emerald-50 text-emerald-600 border border-emerald-100 rounded px-1.5 py-0.5">VERIFIED</span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* FAQ Section */}
              <FaqSection setCurrentPage={setCurrentPage} />

              {/* Ready to Surge CTA Section */}
              <section id="cta-block" className="max-w-5xl mx-auto px-4 sm:px-6">
                <div className="bg-[#123e35] text-white rounded-3xl p-8 sm:p-12 relative overflow-hidden text-center space-y-6 shadow-md border border-[#0f342e]">
                  <div className="absolute top-0 left-0 w-64 h-64 bg-white/5 rounded-full blur-3xl" />
                  <div className="absolute bottom-0 right-0 w-80 h-80 bg-[#bc5f40]/10 rounded-full blur-3xl" />

                  <h3 className="text-3xl sm:text-4xl font-extrabold font-display leading-tight text-white">Ready to Surge Ahead of your Local Competition?</h3>
                  <p className="text-slate-200 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed font-semibold">
                    Let's work together to unlock your local business's true organic potential. Get in touch or build your customized strategy audit to instantly discover neighborhood keyword opportunities.
                  </p>

                  <div className="pt-4 flex flex-col sm:flex-row gap-4 justify-center">
                    <button
                      onClick={handleContactOfficeClick}
                      className="bg-white/10 hover:bg-white/20 text-white border border-white/10 text-sm font-bold px-7 py-4 rounded-xl cursor-pointer"
                    >
                      Contact Team Office
                    </button>
                  </div>
                </div>
              </section>

            </motion.div>
          )}
          {/* ABOUT SCREEN */}
          {currentPage === 'about' && (
            <motion.div
              key="about"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-4xl mx-auto px-4 sm:px-6 py-16 space-y-12"
            >
              <div className="text-center space-y-3">
                <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">Our Company</span>
                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black font-display text-[#151716] leading-none">
                  Our Mission: Your Local Success
                </h1>
                <p className="text-[#4e524f] max-w-2xl mx-auto text-sm sm:text-base leading-relaxed font-semibold">
                  We are driven by a single purpose: to empower local businesses to thrive in the digital landscape.
                </p>
              </div>

              <div className="p-8 bg-white rounded-2xl space-y-4 border border-[#dfded4] text-[#4e524f] leading-relaxed text-sm font-medium shadow-xs">
                <p>
                  At Local Surge, we believe that every service business, plumber, restaurant, boutique, or dental practice, deserves to be discovered by its community. In a world crowded with complex online platforms, getting your neighborhood presence aligned and visible shouldn't require tens of thousands of dollars in overpaid developer retainers or hidden fees.
                </p>
                <p>
                  Our mission is to bridge the gap between you and your localized customers. We do this through modern, expert-level, and completely transparent local search strategies. Our services are lightweight, powerful, and built to scale your bookings with zero friction.
                </p>
              </div>

              {/* Values */}
              <div className="space-y-6">
                <h3 className="text-lg font-bold font-display text-[#151716] text-center uppercase tracking-wide">Our Core Pillars</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-[#faf9f6]/85 border border-[#dfded4] p-6 rounded-2xl space-y-2 text-center shadow-xs hover:border-[#123e35]/35 transition-colors">
                    <span className="text-2xl font-black text-[#bc5f40] font-mono">01</span>
                    <h4 className="font-extrabold text-[#151716] font-display">Absolute Transparency</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">We believe in clear communication and straightforward pricing reporting. No smoke, no mirrors.</p>
                  </div>
                  <div className="bg-[#faf9f6]/85 border border-[#dfded4] p-6 rounded-2xl space-y-2 text-center shadow-xs hover:border-[#123e35]/35 transition-colors">
                    <span className="text-2xl font-black text-[#bc5f40] font-mono">02</span>
                    <h4 className="font-extrabold text-[#151716] font-display">Results-Driven Design</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">Our metrics are focused: Google Maps rankings, organic traffic volume, and direct inquiry counts.</p>
                  </div>
                  <div className="bg-[#faf9f6]/85 border border-[#dfded4] p-6 rounded-2xl space-y-2 text-center shadow-xs hover:border-[#123e35]/35 transition-colors">
                    <span className="text-2xl font-black text-[#123e35] font-mono">03</span>
                    <h4 className="font-extrabold text-[#151716] font-display">Agile Innovation</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">Local algorithms pivot. We stay ahead of the curve to keep your rankings consistent.</p>
                  </div>
                </div>
              </div>

              {/* Team Section */}
              <div className="space-y-6 pt-4 text-center">
                <h3 className="text-lg font-bold font-display text-[#151716] uppercase">Meet Our Leadership</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <div className="bg-white border border-[#dfded4] rounded-2xl p-5 hover:border-[#123e35]/30 transition shadow-xs">
                    <div className="w-16 h-16 rounded-full bg-[#f7f6f2] border border-[#dfded4] mx-auto font-display font-black text-[#123e35] flex items-center justify-center text-sm">S</div>
                    <h4 className="font-extrabold text-sm text-[#151716] mt-3">Sachidanand</h4>
                    <p className="text-[10px] uppercase font-bold text-[#bc5f40] font-mono mt-1">SEO Lead Strategist</p>
                  </div>
                  <div className="bg-white border border-[#dfded4] rounded-2xl p-5 hover:border-[#123e35]/30 transition shadow-xs">
                    <div className="w-16 h-16 rounded-full bg-[#f7f6f2] border border-[#dfded4] mx-auto font-display font-black text-[#123e35] flex items-center justify-center text-sm">JS</div>
                    <h4 className="font-extrabold text-sm text-[#151716] mt-3">Jitendra Singh</h4>
                    <p className="text-[10px] uppercase font-bold text-[#bc5f40] font-mono mt-1">Lead Systems Developer</p>
                  </div>
                  <div className="bg-white border border-[#dfded4] rounded-2xl p-5 hover:border-[#123e35]/30 transition shadow-xs">
                    <div className="w-16 h-16 rounded-full bg-[#f7f6f2] border border-[#dfded4] mx-auto font-display font-black text-[#123e35] flex items-center justify-center text-sm">AN</div>
                    <h4 className="font-extrabold text-sm text-[#151716] mt-3">Anudeep</h4>
                    <p className="text-[10px] uppercase font-bold text-[#bc5f40] font-mono mt-1">Content Marketing Head</p>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* WHY CHOOSE US */}
          {currentPage === 'why-us' && (
            <motion.div
              key="why-us"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-4xl mx-auto px-4 sm:px-6 py-16 space-y-12"
            >
              <div className="text-center space-y-3">
                <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">Our Edge</span>
                <h1 className="text-3xl sm:text-4xl font-black font-display text-[#151716] tracking-tight leading-tight">
                  Why Choose Local Surge?
                </h1>
                <p className="text-[#4e524f] max-w-2xl mx-auto text-sm sm:text-base font-semibold">
                  As a premier provider of the best local seo services, Local Surge SEO eliminates client anxiety. We design high-performing local seo services tailored directly to your neighborhood search targets, without any middleman padding.
                </p>
              </div>

              {/* Bento grid comparisons */}
              <div className="grid grid-cols-1 md:grid-cols-6 gap-6">
                {/* Highlight 1 */}
                <div className="md:col-span-3 bg-white border border-[#dfded4] rounded-2xl p-6 space-y-3 shadow-xs hover:border-[#123e35]/30 hover:shadow-sm transition-all duration-300">
                  <div className="w-10 h-10 rounded bg-[#123e35]/10 flex items-center justify-center text-[#123e35]">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <h4 className="font-extrabold text-[#151716] text-base">Direct In-House Communication</h4>
                  <p className="text-xs text-[#4e524f] font-medium leading-relaxed">
                    Speak directly with the search expert engineering your domain keyword mappings. No accounts managers, no tickets lag, and no translated client portal delays.
                  </p>
                </div>

                {/* Highlight 2 */}
                <div className="md:col-span-3 bg-white border border-[#dfded4] rounded-2xl p-6 space-y-3 shadow-xs hover:border-[#123e35]/30 hover:shadow-sm transition-all duration-300">
                  <div className="w-10 h-10 rounded bg-[#123e35]/10 flex items-center justify-center text-[#123e35]">
                    <Zap className="w-5 h-5" />
                  </div>
                  <h4 className="font-extrabold text-[#151716] text-base">Lightning-Fast Deployments</h4>
                  <p className="text-xs text-[#4e524f] font-medium leading-relaxed">
                    Most companies take 4-6 weeks to build initial citations or code a local Schema. Because we maintain our core tooling in-house, your preliminary maps strategy commits are published in days.
                  </p>
                </div>

                {/* Wide Bento */}
                <div className="md:col-span-6 bg-[#123e35] text-white rounded-2xl p-8 relative overflow-hidden border border-[#0f342e] space-y-4 shadow-sm">
                  <div className="absolute right-0 top-0 translate-x-12 -translate-y-12 w-48 h-48 bg-[#bc5f40]/5 rounded-full blur-2xl" />
                  <span className="px-2.5 py-1 text-[9px] font-bold font-mono tracking-wider bg-white/10 text-[#faf9f6] border border-white/10 rounded uppercase">Offline to Online Transformation</span>
                  <p className="text-xl sm:text-2xl font-bold font-display text-white">Not online yet? We'll build your neighborhood's digital front door.</p>
                  <p className="text-xs text-slate-200 max-w-xl leading-relaxed">
                    If you don't even have a live domain or profile, we deploy our Single-Page Blast setup or Starter Boost. Go from completely invisible neighborhood vendor to the unmissable localized service within your first 30 days.
                  </p>
                  <ul className="flex flex-wrap gap-4 text-xs font-mono font-bold text-[#faf9f6]/95">
                    <li className="flex items-center gap-1">✔ High Speed Hosting</li>
                    <li className="flex items-center gap-1">✔ Semantic Citation Synch</li>
                    <li className="flex items-center gap-1">✔ Mobile Touch Optimized</li>
                  </ul>
                </div>
              </div>

              {/* Onboarding Timeline Section */}
              <div className="mt-16 border-t border-[#dfded4] pt-12 space-y-10">
                <div className="text-center space-y-3 max-w-2xl mx-auto">
                  <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono font-bold">Frictionless Framework</span>
                  <h3 className="text-2xl sm:text-3xl font-black font-display text-[#151716] tracking-tight">
                    Our 30-Day Local SEO Setup & Onboarding Roadmap
                  </h3>
                  <p className="text-xs sm:text-sm text-[#4e524f] font-semibold leading-relaxed">
                    Detailing our systematic local seo onboarding milestones. We configure your localized assets quickly, showing you exactly how we optimize your footprint.
                  </p>
                </div>

                <div className="relative max-w-3xl mx-auto mt-12 pl-6 sm:pl-8 border-l-2 border-[#123e35]/30 space-y-12 text-left">
                  {/* Step 1 */}
                  <div className="relative">
                    <div className="absolute -left-[35px] sm:-left-[43px] top-0 w-8 h-8 rounded-full bg-[#123e35] text-[#faf9f6] flex items-center justify-center text-xs font-bold font-mono border-4 border-[#f7f6f2] shadow-xs">
                      01
                    </div>
                    <div className="space-y-2 font-sans bg-white border border-[#dfded4] p-5 rounded-2xl shadow-2xs">
                      <h4 className="font-extrabold text-[#151716] text-sm sm:text-base">Days 1–7: NAP & Citation Integrity Audit</h4>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        We kickoff your local seo onboarding by auditing Name, Address, and Phone (NAP) consistency across 100+ citation indexes. We clean up duplicate listings and correct historical mismatches to remove downranking flags.
                      </p>
                    </div>
                  </div>

                  {/* Step 2 */}
                  <div className="relative">
                    <div className="absolute -left-[35px] sm:-left-[43px] top-0 w-8 h-8 rounded-full bg-[#123e35] text-[#faf9f6] flex items-center justify-center text-xs font-bold font-mono border-4 border-[#f7f6f2] shadow-xs">
                      02
                    </div>
                    <div className="space-y-2 font-sans bg-white border border-[#dfded4] p-5 rounded-2xl shadow-2xs">
                      <h4 className="font-extrabold text-[#151716] text-sm sm:text-base">Days 8–14: GBP Calibration & Coordinate Binding</h4>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        We execute core Google Business Profile updates: prioritizing primary categories, loading geo-tagged media assets, and injecting localized schema coordinates to tell search crawlers exactly where you operate.
                      </p>
                    </div>
                  </div>

                  {/* Step 3 */}
                  <div className="relative">
                    <div className="absolute -left-[35px] sm:-left-[43px] top-0 w-8 h-8 rounded-full bg-[#123e35] text-[#faf9f6] flex items-center justify-center text-xs font-bold font-mono border-4 border-[#f7f6f2] shadow-xs">
                      03
                    </div>
                    <div className="space-y-2 font-sans bg-white border border-[#dfded4] p-5 rounded-2xl shadow-2xs">
                      <h4 className="font-extrabold text-[#151716] text-base">Days 15–21: Citation Sync & Submissions</h4>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        We submit your aligned profile to tier-1 business directories and mapping index aggregators (Apple Maps, Bing Places, Yelp). This citation management phase locks in your local prominence anchors nationwide.
                      </p>
                    </div>
                  </div>

                  {/* Step 4 */}
                  <div className="relative">
                    <div className="absolute -left-[35px] sm:-left-[43px] top-0 w-8 h-8 rounded-full bg-[#bc5f40] text-[#faf9f6] flex items-center justify-center text-xs font-bold font-mono border-4 border-[#f7f6f2] shadow-xs">
                      04
                    </div>
                    <div className="space-y-2 font-sans bg-white border border-[#dfded4] p-5 rounded-2xl shadow-2xs">
                      <h4 className="font-extrabold text-[#151716] text-base">Days 22–30: Review Velocity Loops & Active Campaign Setup</h4>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        We set up SMS and post-transaction feedback workflows to consistently boost review velocity. We deliver your finalized local listing audit roadmap and launch your ongoing localized search campaign.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* PRICING SCREEN */}
          {currentPage === 'pricing' && (
            <motion.div
              key="pricing"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-6xl mx-auto px-4 sm:px-6 py-16 space-y-10"
            >
              <div className="text-center space-y-4 max-w-2xl mx-auto">
                <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">Simple & Clear Slabs</span>
                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-black font-display text-[#151716] tracking-tight whitespace-normal">
                  Transparent Pricing for Every Business
                </h1>
                <p className="text-[#4e524f] font-medium text-sm sm:text-base leading-relaxed">
                  Looking for the best free website builder for local business visibility or a custom franchise design? Choose the local package that matches your operational appetite. No long-term contracts. No activation locks.
                </p>

                {/* Billing toggle */}
                <div className="inline-flex items-center p-1 bg-white rounded-xl mt-4 border border-[#dfded4]">
                  <button
                    onClick={() => setBillingPeriod('monthly')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold leading-none cursor-pointer transition-all ${billingPeriod === 'monthly' ? 'bg-[#123e35] text-white shadow-sm' : 'text-[#4e524f] hover:text-[#111111]'
                      }`}
                  >
                    Billed Monthly
                  </button>
                  <button
                    onClick={() => setBillingPeriod('yearly')}
                    className={`px-4 py-2 rounded-lg text-xs font-bold leading-none cursor-pointer transition-all flex items-center gap-1.5 ${billingPeriod === 'yearly' ? 'bg-[#123e35] text-white shadow-sm' : 'text-[#4e524f] hover:text-[#111111]'
                      }`}
                  >
                    Billed Yearly
                    <span className="bg-[#bc5f40]/20 text-[#bc5f40] border border-[#bc5f40]/40 text-[9px] font-black font-mono leading-none px-1.5 py-0.5 rounded-sm">Save 20%</span>
                  </button>
                </div>
              </div>

              {/* Pricing Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-stretch pt-6">
                {PLANS.map((plan) => {
                  const calculatedPrice = billingPeriod === 'yearly' ? Math.round(plan.price * 0.8) : plan.price;
                  const isSelected = plan.id === selectedPricingPlanId;
                  return (
                    <div
                      key={plan.id}
                      onClick={() => {
                        setSelectedPricingPlanId(plan.id);
                        setPreselectedPlan(plan);
                      }}
                      className={`bg-white border rounded-2xl p-6.5 flex flex-col justify-between transition-all hover:shadow-md relative overflow-hidden cursor-pointer ${isSelected
                        ? 'border-[#123e35] ring-4 ring-[#123e35]/15 shadow-sm bg-[#faf9f6]/95'
                        : plan.popular
                          ? 'border-[#dfded4] hover:border-[#123e35]/60 shadow-xs'
                          : 'border-[#dfded4] hover:border-[#123e35]/25 shadow-xs'
                        }`}
                    >
                      {isSelected && (
                        <div className="absolute left-0 top-0 bg-[#123e35] text-white text-[9px] font-black tracking-widest py-1 px-3 rounded-br-lg font-mono shadow-sm flex items-center gap-1.5 z-10">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Selected
                        </div>
                      )}

                      {plan.popular && !isSelected && (
                        <div className="absolute right-0 top-0 translate-x-8 translate-y-4 rotate-45 bg-[#bc5f40] text-white text-[9px] font-black tracking-widest py-1.5 px-8 uppercase font-mono shadow-sm">
                          POPULAR
                        </div>
                      )}

                      <div className="space-y-6">
                        <div>
                          <h4 className="font-extrabold text-xl font-display text-[#151716] leading-none">
                            {plan.name}
                          </h4>
                          <p className="text-xs text-[#4e524f] font-semibold mt-2 leading-relaxed min-h-[40px]">
                            {plan.description}
                          </p>
                        </div>

                        {/* Price display */}
                        <div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-5xl font-black font-display text-[#151716] tracking-tight">
                              ${calculatedPrice}
                            </span>
                            <span className="text-[#888b88] font-bold text-xs uppercase font-mono">
                              / mo
                            </span>
                          </div>
                          {plan.id !== 'single-page' && (
                            <span className="text-[10px] text-[#888b88] font-mono tracking-wide uppercase mt-1 inline-block">
                              {billingPeriod === 'yearly' ? 'Billed annually ($' + (calculatedPrice * 12) + ')' : 'No long-term contracts'}
                            </span>
                          )}
                        </div>

                        {/* Features */}
                        <ul className="space-y-3 pt-4 border-t border-[#dfded4]">
                          {plan.features.map((feature, idx) => (
                            <li key={idx} className="flex gap-2.5 items-start text-xs text-[#2d2f2d] font-semibold">
                              <Check className="w-4.5 h-4.5 text-[#123e35] shrink-0 mt-0.5" />
                              <span>{feature}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Convert Button triggers Onboarding Flow */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectPlanAndNavigate(plan.id);
                        }}
                        className={`w-full py-3.5 rounded-xl text-xs font-bold uppercase tracking-wider font-mono mt-8 cursor-pointer transition-all flex items-center justify-center gap-1 ${isSelected
                          ? 'bg-[#123e35] hover:bg-[#185246] text-white shadow-sm hover:scale-102'
                          : plan.popular
                            ? 'bg-[#bc5f40] hover:bg-[#cf6d4e] text-white shadow-sm hover:scale-102'
                            : 'bg-white font-extrabold text-[#4e524f] border border-[#dfded4] hover:bg-[#faf9f6]'
                          }`}
                      >
                        {isSelected
                          ? plan.id === 'single-page' ? 'START FREE PLAN' : 'Selected'
                          : plan.id === 'single-page' ? 'Start Free Plan' : `Select ${plan.name}`}
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Feature Comparison Table */}
              <div className="bg-white border border-[#dfded4] rounded-3xl p-6 sm:p-10 shadow-xs space-y-6">
                <div className="text-center max-w-xl mx-auto space-y-2">
                  <h3 className="font-extrabold text-lg text-[#151716] font-display">Deep Feature Comparison</h3>
                  <p className="text-xs text-[#4e524f] font-semibold">
                    Compare features side-by-side. Make an informed choice to dominate your local geographic niche.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-semibold text-[#4e524f]">
                    <thead>
                      <tr className="border-b border-[#dfded4] text-[10px] uppercase font-mono font-black text-[#151716]">
                        <th className="py-4 pr-4">Capability & Services</th>
                        <th className="py-4 px-4 text-center">Single-Page Blast</th>
                        <th className="py-4 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Starter Boost</th>
                        <th className="py-4 pl-4 text-center">Premium Surge</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#dfded4]/60">

                      {/* Section 1: Core Website Setup */}
                      <tr className="bg-[#faf9f6]/40">
                        <td colSpan={4} className="py-3 font-extrabold text-xs text-[#bc5f40] uppercase font-mono tracking-wider">Core Website Setup</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Responsive Design</td>
                        <td className="py-3 px-4 text-center">Single Scroll</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Single Scroll</td>
                        <td className="py-3 pl-4 text-center">Multi-Page Silos</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Hosting & CDN Mappings</td>
                        <td className="py-3 px-4 text-center">Cloud Hosted</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Cloud Hosted</td>
                        <td className="py-3 pl-4 text-center">Premium CDN Mappings</td>
                      </tr>

                      {/* Section 2: Local Optimization */}
                      <tr className="bg-[#faf9f6]/40">
                        <td colSpan={4} className="py-3 font-extrabold text-xs text-[#bc5f40] uppercase font-mono tracking-wider">Local SEO & GBP</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">GBP Setup & Sync</td>
                        <td className="py-3 px-4 text-center">Support Guides</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Full Setup & Sync</td>
                        <td className="py-3 pl-4 text-center">Priority Managed Sync</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Citation Directory Listings</td>
                        <td className="py-3 px-4 text-center">—</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Top 20 Syndications</td>
                        <td className="py-3 pl-4 text-center">50+ Authority Citations</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Local Schema JSON-LD</td>
                        <td className="py-3 px-4 text-center">Basic Tags</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Advanced Coordinates</td>
                        <td className="py-3 pl-4 text-center">Bespoke Service Schema</td>
                      </tr>

                      {/* Section 3: Doorway Risk Protection */}
                      <tr className="bg-amber-50/50">
                        <td colSpan={4} className="py-3 font-extrabold text-xs text-amber-700 uppercase font-mono tracking-wider">
                          ⚠️ Content Authority & Doorway Risk
                        </td>
                      </tr>
                      <tr>
                        <td className="py-4 pr-4 font-extrabold text-[#151716]">
                          Custom Copywriting
                          <span className="block text-[10px] font-semibold text-[#888b88] font-mono leading-tight mt-0.5">
                            Google penalizes duplicate template text
                          </span>
                        </td>
                        <td className="py-4 px-4 text-center text-red-600 font-extrabold bg-red-50/10">
                          Template Based
                          <span className="block text-[9px] text-red-500 font-mono mt-0.5">High Doorway Risk</span>
                        </td>
                        <td className="py-4 px-4 text-center bg-amber-50/30 border-x border-[#dfded4] text-amber-700 font-extrabold">
                          Curated Local Blocks
                          <span className="block text-[9px] text-amber-600 font-mono mt-0.5">Low Doorway Risk</span>
                        </td>
                        <td className="py-4 pl-4 text-center text-[#123e35] font-extrabold bg-emerald-50/15">
                          100% Bespoke Text
                          <span className="block text-[9px] text-emerald-600 font-mono mt-0.5">Guaranteed Doorway Safe</span>
                        </td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Dynamic Blogging Assets</td>
                        <td className="py-3 px-4 text-center">—</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">—</td>
                        <td className="py-3 pl-4 text-center">4 Custom Articles / Month</td>
                      </tr>

                      {/* Section 4: Support */}
                      <tr className="bg-[#faf9f6]/40">
                        <td colSpan={4} className="py-3 font-extrabold text-xs text-[#bc5f40] uppercase font-mono tracking-wider">Support & Strategy</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Consultation Channels</td>
                        <td className="py-3 px-4 text-center">Self-service Documentation</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">Email Ticket Support</td>
                        <td className="py-3 pl-4 text-center">Bi-Weekly Strategy Calls</td>
                      </tr>
                      <tr>
                        <td className="py-3 pr-4 font-bold text-[#151716]">Dedicated SEO Architect</td>
                        <td className="py-3 px-4 text-center">—</td>
                        <td className="py-3 px-4 text-center bg-[#faf9f6] border-x border-[#dfded4]">—</td>
                        <td className="py-3 pl-4 text-center">Yes - Senior Account Lead</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Custom inquiry option */}
              <div className="bg-white border border-[#dfded4] rounded-2xl p-6 text-center max-w-2xl mx-auto space-y-3 shadow-xs">
                <h5 className="font-extrabold text-sm text-[#151716]">Need a Custom Plan or Help Getting Online?</h5>
                <p className="text-xs text-[#4e524f] font-semibold max-w-md mx-auto">
                  We formulate tailored multi-city packages or coordinate full enterprise multi-location setups based on your unique niche parameters. Let's build a dedicated brief.
                </p>
                <div className="pt-2">
                  <button
                    onClick={() => handlePricingPrefillContact('Custom/Enterprise Setup')}
                    className="inline-flex items-center gap-1.5 px-4.5 py-2.5 rounded-xl text-xs font-bold bg-[#faf9f6]/95 text-[#123e35] hover:text-[#185246] shadow-xs border border-[#dfded4] hover:bg-[#f2f0ea] cursor-pointer"
                  >
                    Request Custom Strategy Invoice
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Local SEO Onboarding Process & Setup */}
              <div className="bg-white border border-[#dfded4] rounded-3xl p-6 sm:p-10 shadow-xs space-y-6">
                <div className="text-center max-w-xl mx-auto space-y-2">
                  <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">Streamlined Workflow</span>
                  <h3 className="font-extrabold text-2xl text-[#151716] font-display">Our Local SEO Onboarding Process & Setup</h3>
                  <p className="text-xs text-[#4e524f] font-semibold">
                    How does SEO onboarding work? From intake audit to Map Pack surge in 4 transparent milestones.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-4">
                  <div className="bg-[#faf9f6] p-5 rounded-2xl border border-[#dfded4] space-y-2">
                    <span className="text-[11px] font-black font-mono text-[#bc5f40]">STEP 01</span>
                    <h4 className="font-extrabold text-sm text-[#151716]">Intake & Business NAP Audit</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed">
                      We audit your primary Google Business Profile category, phone numbers, and physical address consistency across Tier-1 databases.
                    </p>
                  </div>
                  <div className="bg-[#faf9f6] p-5 rounded-2xl border border-[#dfded4] space-y-2">
                    <span className="text-[11px] font-black font-mono text-[#bc5f40]">STEP 02</span>
                    <h4 className="font-extrabold text-sm text-[#151716]">Geo-Grid & Competitor Scan</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed">
                      We benchmark your exact coordinates and radius against top 3 ranking local competitors to find citation and review gaps.
                    </p>
                  </div>
                  <div className="bg-[#faf9f6] p-5 rounded-2xl border border-[#dfded4] space-y-2">
                    <span className="text-[11px] font-black font-mono text-[#bc5f40]">STEP 03</span>
                    <h4 className="font-extrabold text-sm text-[#151716]">Schema & Citation Sync</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed">
                      We deploy localized JSON-LD schemas and push standardized NAP listings to Apple Maps, Bing, Yelp, and key directories.
                    </p>
                  </div>
                  <div className="bg-[#faf9f6] p-5 rounded-2xl border border-[#dfded4] space-y-2">
                    <span className="text-[11px] font-black font-mono text-[#bc5f40]">STEP 04</span>
                    <h4 className="font-extrabold text-sm text-[#151716]">Map Pack Surge & Reporting</h4>
                    <p className="text-xs text-[#4e524f] leading-relaxed">
                      Track local phone call surges, direction requests, and ranking velocity directly from your transparent client dashboard.
                    </p>
                  </div>
                </div>
              </div>

              {/* FAQ Section */}
              <FaqSection setCurrentPage={setCurrentPage} />
            </motion.div>
          )}

          {/* CONTACT SCREEN */}
          {currentPage === 'contact' && (
            <motion.div
              key="contact"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-4xl mx-auto px-4 sm:px-6 py-16 space-y-12"
            >
              <div className="text-center space-y-3">
                <span className="text-xs font-bold uppercase tracking-widest text-[#bc5f40] font-mono">Contact Office</span>
                <h1 className="text-3xl sm:text-4xl font-black font-display text-[#151716] leading-none font-display">Get in Touch</h1>
                <p className="text-[#4e524f] max-w-lg mx-auto text-sm font-semibold">
                  Have a question or ready to coordinate your manual onboarding? We'd love to hear from you directly.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">

                {/* Details side */}
                <div className="md:col-span-5 space-y-6">
                  <div className="bg-white border border-[#dfded4] p-5 rounded-2xl shadow-xs space-y-4">
                    <h3 className="font-bold text-sm text-[#151716] font-display">Direct Email Outreach</h3>

                    <div className="space-y-4">
                      <div className="flex gap-3 text-xs leading-relaxed text-[#4e524f] font-semibold">
                        <Mail className="w-5 h-5 text-[#bc5f40] shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold text-[#151716]">General Information</p>
                          <a href="mailto:contact@localsurgeseo.com" className="text-[#123e35] hover:underline font-bold">
                            contact@localsurgeseo.com
                          </a>
                        </div>
                      </div>

                      <div className="flex gap-3 text-xs leading-relaxed text-[#4e524f] font-semibold">
                        <Clock className="w-5 h-5 text-[#bc5f40] shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold text-[#151716]">Standard Business Hours</p>
                          <p>Monday - Friday: 9:00 AM - 5:00 PM</p>
                          <p className="text-[#bc5f40] font-bold mt-1">Saturday - Sunday: Closed</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 bg-[#faf9f6] border border-[#e2dfd5] rounded-xl text-xs text-[#5c605d] leading-relaxed font-semibold">
                    To ensure focused and highly efficient communication, we process all initial onboarding inquiries via secure email or direct strategy audit first. We look forward to a point-to-point conversation about your rankings potential.
                  </div>
                </div>

                {/* Form side */}
                <div id="manual-inquiry-container" className="md:col-span-7 bg-white border border-[#dfded4] rounded-2xl p-6.5 shadow-xs transition-all duration-300">
                  {contactSuccess ? (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="text-center py-6 space-y-6"
                    >
                      <div className="w-16 h-16 rounded-full bg-[#123e35]/10 text-[#123e35] mx-auto flex items-center justify-center animate-bounce">
                        <Check className="w-8 h-8" />
                      </div>
                      <div className="space-y-2">
                        <h3 className="text-xl font-bold font-display text-[#151716]">Inquiry Submitted!</h3>
                        <p className="text-xs text-[#bc5f40] font-bold uppercase font-mono tracking-widest">Pending Review Activated</p>
                        <p className="text-xs text-[#4e524f] max-w-sm mx-auto font-semibold leading-relaxed">
                          Thank you for choosing <strong>Local Surge SEO</strong>. Your PDF Growth Campaign Plan document is downloading automatically right now.
                        </p>
                      </div>

                      <div className="bg-[#faf9f6] border border-[#dfded4] rounded-xl p-4 text-left text-xs space-y-2.5 max-w-md mx-auto">
                        <div className="flex items-center justify-between text-[10px] font-bold text-[#888b88] uppercase font-mono pb-1.5 border-b border-[#dfded4]">
                          <span>Reference Details</span>
                          <span className="text-[#123e35]">LSS-PENDING</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#888b88]">Selected Plan:</span>
                          <span className="font-bold text-[#151716]">{PLANS.find(p => p.id === cntPlan)?.name || 'Custom Setup'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#888b88]">Status:</span>
                          <span className="font-bold text-[#bc5f40] uppercase font-mono text-[10px] tracking-wider">Pending Assignment</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#888b88]">Contact Name:</span>
                          <span className="font-bold text-[#151716]">{cntName}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#888b88]">Email Address:</span>
                          <span className="font-bold text-[#151716]">{cntEmail}</span>
                        </div>
                      </div>

                      <div className="pt-2 text-center space-y-2">
                        <p className="text-[10px] text-[#888b88] font-semibold">If your download didn't start automatically, click below:</p>
                        <button
                          onClick={() => handleGeneratePDF(cntPlan || 'custom', cntName, cntEmail)}
                          className="inline-flex items-center gap-1.5 px-4.5 py-2.5 rounded-xl text-xs font-bold bg-[#123e35] text-white hover:bg-[#185246] shadow-xs cursor-pointer"
                        >
                          Download Actions PDF
                        </button>
                      </div>

                      <div className="pt-4 border-t border-[#dfded4]">
                        <button
                          onClick={() => {
                            setContactSuccess(false);
                            setCntFirstName('');
                            setCntLastName('');
                            setCntEmail('');
                            setCntPhone('');
                            setCntOwnsBusiness('');
                            setCntBusinessName('');
                            setCntBusinessType('');
                            setCntHasWebsite('');
                            setCntWebsiteUrl('');
                            setCntConsentCall(false);
                            setCntConsentSms(false);
                            setContactError('');
                            setCntMessage('');
                            setCntSubject('');
                          }}
                          className="text-xs text-[#888b88] hover:text-[#123e35] font-bold underline cursor-pointer"
                        >
                          Submit Another Inquiry
                        </button>
                      </div>
                    </motion.div>
                  ) : (
                    <form
                      onSubmit={handleContactSubmit}
                      className="space-y-5"
                      toolname="contact_form"
                      tooldescription="Submit a consultation request or general inquiry to Local Surge SEO team"
                      toolautosubmit="false"
                    >
                      <div className="space-y-2.5">
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#123e35]/5 border border-[#123e35]/15 text-[#123e35] text-[11px] font-semibold">
                          <Bot className="w-4 h-4 text-[#bc5f40] shrink-0" />
                          <span><strong>AI Agent Ready (WebMCP Protocol)</strong> — Your AI assistant can complete this form for you. Human review is required before submission.</span>
                        </div>

                        {isAiAgentFilled && (
                          <motion.div
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs font-semibold flex items-center justify-between shadow-2xs"
                          >
                            <div className="flex items-center gap-2">
                              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span><strong>✓ Form Populated by AI Agent</strong> — Please review the details below and click Submit to confirm your inquiry.</span>
                            </div>
                          </motion.div>
                        )}
                      </div>

                      <h3 className="font-bold text-[#151716] font-display">Manual Inquiry Request</h3>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="cnt-full-name-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            First Name *
                          </label>
                          <input
                            id="cnt-full-name-input"
                            type="text"
                            required
                            autoComplete="given-name"
                            maxLength={50}
                            toolparamtitle="First Name"
                            toolparamdescription="Contact person's first name"
                            placeholder="e.g. Marcus"
                            value={cntFirstName}
                            onChange={(e) => setCntFirstName(e.target.value)}
                            className={`bg-[#faf9f6]/95 border rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40] transition-all duration-300 ${shouldBlinkNameInput
                              ? 'border-[#bc5f40] ring-4 ring-[#bc5f40]/25 bg-amber-50 animate-pulse'
                              : 'border-[#dfded4]'
                              }`}
                          />
                        </div>
                        <div>
                          <label htmlFor="cnt-last-name-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Last Name *
                          </label>
                          <input
                            id="cnt-last-name-input"
                            type="text"
                            required
                            autoComplete="family-name"
                            maxLength={50}
                            toolparamtitle="Last Name"
                            toolparamdescription="Contact person's last name"
                            placeholder="e.g. Chen"
                            value={cntLastName}
                            onChange={(e) => setCntLastName(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="cnt-email-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Email Address *
                          </label>
                          <input
                            id="cnt-email-input"
                            type="email"
                            required
                            autoComplete="email"
                            maxLength={100}
                            toolparamtitle="Email Address"
                            toolparamdescription="Enter your business contact email address"
                            placeholder="e.g. contact@domain.com"
                            value={cntEmail}
                            onChange={(e) => setCntEmail(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                          />
                        </div>
                        <div>
                          <label htmlFor="cnt-phone-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Phone Number {(cntConsentCall || cntConsentSms) ? '*' : '(optional)'}
                          </label>
                          <input
                            id="cnt-phone-input"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            maxLength={25}
                            required={cntConsentCall || cntConsentSms}
                            toolparamtitle="Phone Number"
                            toolparamdescription="Best phone number to reach the contact, including area code"
                            placeholder="e.g. (408) 555-0123"
                            value={cntPhone}
                            onChange={(e) => setCntPhone(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Preferred Growth Tier *
                          </label>
                          <select
                            required
                            toolparamtitle="Preferred Growth Tier"
                            toolparamdescription="Select desired Local SEO service tier (Free, Starter, Premium, Custom)"
                            value={cntPlan}
                            onChange={(e) => setCntPlan(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] cursor-pointer focus:outline-none focus:border-[#bc5f45]"
                          >
                            <option value="" className="bg-white text-[#888b88]">— Select Your Tier — *</option>
                            <option value="single-page" className="bg-white text-[#1a1c1a]">Single-Page Blast (Free)</option>
                            <option value="starter" className="bg-white text-[#1a1c1a]">Starter Boost ($999/mo)</option>
                            <option value="premium" className="bg-white text-[#1a1c1a]">Premium Surge ($1999/mo)</option>
                            <option value="custom" className="bg-white text-[#1a1c1a]">Custom Configuration</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Inquiry Subject
                          </label>
                          <input
                            type="text"
                            toolparamtitle="Inquiry Subject"
                            toolparamdescription="Primary topic or service inquiry"
                            placeholder="e.g. Local keywords scan"
                            value={cntSubject}
                            onChange={(e) => setCntSubject(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1.5 font-mono">
                          Additional Business Message / Questions
                        </label>
                        <textarea
                          rows={4}
                          toolparamtitle="Message Body"
                          toolparamdescription="Detail your business goals, project scope, or questions"
                          placeholder="Share details about your business category, current rankings, or what area you want to dominate..."
                          value={cntMessage}
                          onChange={(e) => setCntMessage(e.target.value)}
                          className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <fieldset className="space-y-2">
                          <legend className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">Do you own a business?</legend>
                          <div className="flex items-center gap-5 text-xs font-semibold text-[#1a1c1a]">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name="cnt-owns-business"
                                value="yes"
                                checked={cntOwnsBusiness === 'yes'}
                                onChange={() => setCntOwnsBusiness('yes')}
                                className="accent-[#123e35] w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>Yes</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name="cnt-owns-business"
                                value="no"
                                checked={cntOwnsBusiness === 'no'}
                                onChange={() => setCntOwnsBusiness('no')}
                                className="accent-[#123e35] w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>No</span>
                            </label>
                          </div>
                        </fieldset>
                        <fieldset className="space-y-2">
                          <legend className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">Do you already have a website?</legend>
                          <div className="flex items-center gap-5 text-xs font-semibold text-[#1a1c1a]">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name="cnt-has-website"
                                value="yes"
                                checked={cntHasWebsite === 'yes'}
                                onChange={() => setCntHasWebsite('yes')}
                                className="accent-[#123e35] w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>Yes</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name="cnt-has-website"
                                value="no"
                                checked={cntHasWebsite === 'no'}
                                onChange={() => setCntHasWebsite('no')}
                                className="accent-[#123e35] w-3.5 h-3.5 cursor-pointer"
                              />
                              <span>No</span>
                            </label>
                          </div>
                        </fieldset>
                      </div>

                      {cntOwnsBusiness === 'yes' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label htmlFor="cnt-business-type-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                              Type of Business *
                            </label>
                            <input
                              id="cnt-business-type-input"
                              type="text"
                              required
                              maxLength={100}
                              toolparamtitle="Business Type"
                              toolparamdescription="What kind of business the contact runs, e.g. florist, general store, plumber"
                              placeholder="e.g. Florist, General store, Plumber"
                              value={cntBusinessType}
                              onChange={(e) => setCntBusinessType(e.target.value)}
                              className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                            />
                          </div>
                          <div>
                            <label htmlFor="cnt-business-name-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                              Business Name (optional)
                            </label>
                            <input
                              id="cnt-business-name-input"
                              type="text"
                              autoComplete="organization"
                              maxLength={100}
                              toolparamtitle="Business Name"
                              toolparamdescription="Registered or trading name of the business"
                              placeholder="e.g. Bloom & Stem Florals"
                              value={cntBusinessName}
                              onChange={(e) => setCntBusinessName(e.target.value)}
                              className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                            />
                          </div>
                        </div>
                      )}

                      {cntHasWebsite === 'yes' && (
                        <div>
                          <label htmlFor="cnt-website-input" className="block text-[10px] font-bold text-[#4e524f] uppercase tracking-wide mb-1 font-mono">
                            Website URL *
                          </label>
                          <input
                            id="cnt-website-input"
                            type="text"
                            inputMode="url"
                            autoComplete="url"
                            required
                            maxLength={200}
                            toolparamtitle="Website URL"
                            toolparamdescription="The business's existing website address"
                            placeholder="e.g. www.yourbusiness.com"
                            value={cntWebsiteUrl}
                            onChange={(e) => setCntWebsiteUrl(e.target.value)}
                            className="bg-[#faf9f6]/95 border border-[#dfded4] rounded-xl w-full px-3.5 py-2.5 text-xs text-[#1a1c1a] placeholder-[#888b88] focus:outline-none focus:border-[#bc5f40]"
                          />
                        </div>
                      )}

                      <fieldset className="bg-[#faf9f6] border border-[#dfded4] rounded-xl p-3.5 space-y-2.5">
                        <legend className="px-1 text-[10px] font-bold text-[#4e524f] uppercase tracking-wide font-mono">How may we contact you?</legend>
                        <p className="text-[11px] text-[#4e524f] font-semibold">We'll reply by email. Tick below if you'd also like a phone call or text message.</p>
                        <label className="flex items-start gap-2 text-[11px] text-[#1a1c1a] font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cntConsentCall}
                            onChange={(e) => setCntConsentCall(e.target.checked)}
                            className="accent-[#123e35] mt-0.5 w-3.5 h-3.5 shrink-0 cursor-pointer"
                          />
                          <span>Yes, Local Surge SEO may <strong>call me</strong> back at the phone number above about my inquiry.</span>
                        </label>
                        <label className="flex items-start gap-2 text-[11px] text-[#1a1c1a] font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cntConsentSms}
                            onChange={(e) => setCntConsentSms(e.target.checked)}
                            className="accent-[#123e35] mt-0.5 w-3.5 h-3.5 shrink-0 cursor-pointer"
                          />
                          <span>Yes, Local Surge SEO may <strong>send me text messages (SMS)</strong> about my inquiry. Msg &amp; data rates may apply. Reply STOP to opt out.</span>
                        </label>
                        <p className="text-[10px] text-[#888b88] font-medium">Consent is optional and not a condition of purchase.</p>
                      </fieldset>

                      {contactError && (
                        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-semibold">
                          {contactError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={contactSubmitting}
                        className="w-full bg-[#123e35] hover:bg-[#185246] hover:shadow-xs text-white font-bold py-3.5 rounded-xl text-xs uppercase tracking-wider font-mono cursor-pointer transition-all disabled:opacity-60 disabled:cursor-wait"
                      >
                        {contactSubmitting ? 'Submitting…' : 'Submit Form'}
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Onboarding process & FAQ section */}
              <div className="border-t border-[#dfded4] pt-12 space-y-12 mt-12 text-left">
                {/* Onboarding Timeline Checklist */}
                <div className="space-y-4 max-w-3xl">
                  <span className="text-[10px] font-bold font-mono tracking-widest text-[#bc5f40] uppercase">
                    Onboarding & Strategy Delivery
                  </span>
                  <h3 className="text-xl sm:text-2xl font-black font-display text-[#151716] tracking-tight">
                    What Happens After You Contact Us?
                  </h3>
                  <p className="text-xs sm:text-sm text-[#4e524f] font-semibold leading-relaxed">
                    We maintain a structured, results-oriented onboarding sequence to ensure that your business directories, map coordinates, and schema code get registered cleanly without data lag:
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-white border border-[#dfded4] p-5 rounded-2xl space-y-2">
                    <span className="text-xs font-bold text-[#bc5f40] font-mono">01. Dynamic Campaign Briefing</span>
                    <h4 className="text-sm font-black font-display text-[#151716]">Custom Blueprint Generation</h4>
                    <p className="text-xs text-[#4e524f] font-medium leading-relaxed">
                      Our system immediately packages your growth brief parameters and outputs your dynamic strategy brief PDF document (which downloads automatically upon form submission).
                    </p>
                  </div>

                  <div className="bg-white border border-[#dfded4] p-5 rounded-2xl space-y-2">
                    <span className="text-xs font-bold text-[#bc5f40] font-mono">02. Spatial Coordinate Audit</span>
                    <h4 className="text-sm font-black font-display text-[#151716]">Competitive Grid Analysis</h4>
                    <p className="text-xs text-[#4e524f] font-medium leading-relaxed">
                      Within 24 to 48 hours, our search engine engineers map competitor keyword concentrations, review densities, and citation compliance thresholds in your operating zone.
                    </p>
                  </div>

                  <div className="bg-white border border-[#dfded4] p-5 rounded-2xl space-y-2">
                    <span className="text-xs font-bold text-[#bc5f40] font-mono">03. Profile Sync & Activation</span>
                    <h4 className="text-sm font-black font-display text-[#151716]">Kickoff & Live Deployment</h4>
                    <p className="text-xs text-[#4e524f] font-medium leading-relaxed">
                      We organize a strategy alignment call to confirm account listings, coordinate manager invitations to Google Business Profile, and activate your schema markup.
                    </p>
                  </div>
                </div>

                {/* Consultation FAQs */}
                <div className="bg-white border border-[#dfded4] rounded-3xl p-6 sm:p-8 space-y-6">
                  <h4 className="text-base font-black font-display text-[#151716] pb-3 border-b border-[#dfded4]/65 font-display">
                    Frequently Asked Onboarding Questions
                  </h4>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
                    <div className="space-y-1.5 font-sans">
                      <h5 className="text-xs sm:text-sm font-black text-[#151716] leading-snug">
                        How long does the initial setup take?
                      </h5>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        Free single-page layouts go live in a sandbox environment within 2 to 3 business days. Comprehensive Starter or Premium listings directories synchronization campaigns require 1 to 2 weeks to sync fully.
                      </p>
                    </div>

                    <div className="space-y-1.5 font-sans">
                      <h5 className="text-xs sm:text-sm font-black text-[#151716] leading-snug">
                        Do I need access to my domain name configuration?
                      </h5>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        Yes, pointing your custom domain to our secure cloud servers is required to host your sandbox page. We can either execute this for you directly or provide a 1-page DNS coordinates guide.
                      </p>
                    </div>

                    <div className="space-y-1.5 font-sans">
                      <h5 className="text-xs sm:text-sm font-black text-[#151716] leading-snug">
                        Will I have to pay any setup or setup activation fees?
                      </h5>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        No, we do not require any setup fees or long-term contracts. All of our local SEO plans are billed on a month-to-month subscription basis that you can cancel or change at any time.
                      </p>
                    </div>

                    <div className="space-y-1.5 font-sans">
                      <h5 className="text-xs sm:text-sm font-black text-[#151716] leading-snug">
                        Can you help me set up a Google Business Profile?
                      </h5>
                      <p className="text-xs text-[#4e524f] leading-relaxed font-semibold">
                        Absolutely. If your business doesn't have an active Google Maps profile, we will walk you through Google's physical verification postcard protocols and optimize your business categories.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* LOCAL SEO SCREEN */}
          {currentPage === 'local-seo' && (
            <motion.div
              key="local-seo"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-7xl mx-auto px-4 sm:px-6 py-12"
            >
              <LocalSeoView
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
                setCurrentPage={setCurrentPage}
              />
            </motion.div>
          )}

          {/* SEO TOOL SCREEN (FREE SEO ANALYSIS WITH AI BACKEND!) */}
          {currentPage === 'seo-tool' && (
            <motion.div
              key="seo-tool"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-16"
            >
              <SeoHomeTool
                onOpenOnboarding={() => setCurrentPage('contact')}
                initialUrl={homePrefilledUrl}
                autoAnalyze={homeAutoAnalyze}
                onClearAutoAnalyze={() => setHomeAutoAnalyze(false)}
              />
              {ENABLE_AI_CITATION_WIDGET && (
                <div className="border-t border-[#dfded4] pt-12">
                  <AiCitationReadinessWidget onOpenOnboarding={() => setCurrentPage('contact')} />
                </div>
              )}
              <div className="border-t border-[#dfded4] pt-12">
                <ExploreOtherTools
                  onNavigateToBlogArticle={(slug) => {
                    setActiveArticleSlug(slug);
                    setCurrentPage('blog');
                    if (typeof window !== 'undefined') {
                      window.history.pushState({}, '', `/blog/${slug}#interactive-tool`);
                      window.location.hash = '#interactive-tool';
                    }
                  }}
                />
              </div>
              <div className="border-t border-[#dfded4] pt-12">
                <LocalDirectoryTool onOpenOnboarding={() => handleOpenOnboarding(null)} />
              </div>
            </motion.div>
          )}

          {/* ADMIN LEAD PORTAL */}
          {currentPage === 'admin' && (
            <motion.div
              key="admin"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              {isAdminLoggedIn ? (
                <LeadDashboard
                  leads={leads}
                  onUpdateLeads={fetchLeads}
                  pdfTemplates={pdfTemplates}
                  onUpdateTemplates={fetchPdfTemplates}
                  onGeneratePDF={handleGeneratePDF}
                  onLock={() => {
                    sessionStorage.removeItem('isAdminLoggedIn');
                    sessionStorage.removeItem('adminToken');
                    setIsAdminLoggedIn(false);
                  }}
                />
              ) : (
                <AdminLoginForm
                  onLoginSuccess={() => setIsAdminLoggedIn(true)}
                  onBackToHome={() => setCurrentPage('home')}
                />
              )}
            </motion.div>
          )}

          {/* BLOG SECTION */}
          {currentPage === 'blog' && (
            <motion.div
              key="blog"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <BlogView
                initialSlug={activeArticleSlug}
                onNavigateToArticle={(slug) => setActiveArticleSlug(slug)}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onNavigateToPage={(pageName) => {
                  setCurrentPage(pageName);
                  setActiveArticleSlug(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            </motion.div>
          )}

          {/* DYNAMIC FREE SINGLE-PAGE DEMO SECTION */}
          {currentPage === 'demo' && (
            <motion.div
              key="demo"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <DemoView
                demoSlug={activeDemoSlug || 'local-services-san-jose'}
                onNavigateHome={() => setCurrentPage('home')}
              />
            </motion.div>
          )}


          {/* SITEMAP SECTION */}
          {currentPage === 'site-map' && (
            <motion.div
              key="site-map"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <SitemapView
                setCurrentPage={setCurrentPage}
                onNavigateToArticle={(slug) => {
                  setActiveArticleSlug(slug);
                  setCurrentPage('blog');
                }}
                setActiveStateSlug={setActiveStateSlug}
                setActiveCitySlug={setActiveCitySlug}
                setActiveDemoSlug={setActiveDemoSlug}
              />
            </motion.div>
          )}

          {/* LOCATIONS DIRECTORY INDEX */}
          {currentPage === 'locations-index' && (
            <motion.div
              key="locations-index"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <LocationsIndexView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
                onNavigateToLocation={handleNavigateToLocation}
              />
            </motion.div>
          )}

          {/* LOCATIONS STATE VIEW */}
          {currentPage === 'locations-state' && (
            <motion.div
              key={`loc-state-${activeStateSlug}`}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              {(() => {
                const stateObj = activeStateSlug ? getStateBySlug(activeStateSlug) : null;
                if (stateObj) {
                  return (
                    <LocationsStateView
                      stateData={stateObj}
                      setCurrentPage={setCurrentPage}
                      onOpenOnboarding={() => handleOpenOnboarding(null)}
                      onGetFreeStrategy={handleGetFreeStrategy}
                      onNavigateToLocation={handleNavigateToLocation}
                    />
                  );
                }
                return (
                  <CaliforniaView
                    setCurrentPage={setCurrentPage}
                    onOpenOnboarding={() => handleOpenOnboarding(null)}
                    onGetFreeStrategy={handleGetFreeStrategy}
                    setActiveStateSlug={setActiveStateSlug}
                    setActiveCitySlug={setActiveCitySlug}
                  />
                );
              })()}
            </motion.div>
          )}

          {/* LOCATIONS DISTRICT VIEW */}
          {currentPage === 'locations-district' && (
            <motion.div
              key={`loc-district-${activeCitySlug}`}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              {(() => {
                const distObj = activeCitySlug ? getDistrictBySlug(activeCitySlug) : null;
                if (distObj) {
                  return (
                    <LocationsDistrictView
                      districtData={distObj}
                      setCurrentPage={setCurrentPage}
                      onOpenOnboarding={() => handleOpenOnboarding(null)}
                      onGetFreeStrategy={handleGetFreeStrategy}
                      onNavigateToLocation={handleNavigateToLocation}
                    />
                  );
                }
                return (
                  <LosAngelesSeoView
                    setCurrentPage={setCurrentPage}
                    onOpenOnboarding={() => handleOpenOnboarding(null)}
                    onGetFreeStrategy={handleGetFreeStrategy}
                  />
                );
              })()}
            </motion.div>
          )}

          {/* AI FRONTDESK MARKETING VIEW */}
          {currentPage === 'ai-frontdesk' && (
            <motion.div
              key="ai-frontdesk"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <AiFrontdeskView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
              />
            </motion.div>
          )}

          {/* CALIFORNIA DIRECTORY SECTION */}
          {currentPage === 'california' && (
            <motion.div
              key="california"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <CaliforniaView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
                setActiveStateSlug={setActiveStateSlug}
                setActiveCitySlug={setActiveCitySlug}
              />
              </motion.div>
          )}

          {/* AI FRONTDESK CUSTOMER PORTAL */}
          {currentPage === 'ai-frontdesk-dashboard' && (
            <motion.div
              key="ai-frontdesk-dashboard"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.25 }}
            >
              <FrontdeskDashboard
                onBackToLanding={() => setCurrentPage('ai-frontdesk')}
              />
            </motion.div>
          )}

          {/* LOS ANGELES SEO SECTION */}
          {currentPage === 'los-angeles-seo' && (
            <motion.div
              key="los-angeles-seo"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <LosAngelesSeoView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
              />
            </motion.div>
          )}

          {/* DYNAMIC REGIONAL DIRECTORY STATE/CITY PAGES */}
          {(currentPage === 'state-seo' || currentPage === 'city-seo') && (
            <motion.div
              key={`dir-${activeStateSlug}-${activeCitySlug}`}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <DirectoryView
                setCurrentPage={setCurrentPage}
                stateSlug={activeStateSlug}
                citySlug={activeCitySlug}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
                onGetFreeStrategy={handleGetFreeStrategy}
                setActiveStateSlug={setActiveStateSlug}
                setActiveCitySlug={setActiveCitySlug}
              />
            </motion.div>
          )}

          {/* CASE STUDIES HUB */}
          {currentPage === 'case-studies' && (
            <motion.div
              key="case-studies"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <CaseStudiesView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
              />
            </motion.div>
          )}

          {/* PRIVACY POLICY */}
          {currentPage === 'privacy-policy' && (
            <motion.div
              key="privacy-policy"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <PrivacyPolicy setCurrentPage={setCurrentPage} />
            </motion.div>
          )}

          {/* TERMS OF SERVICE */}
          {currentPage === 'terms-of-service' && (
            <motion.div
              key="terms-of-service"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <TermsOfService setCurrentPage={setCurrentPage} />
            </motion.div>
          )}

          {/* COMPETITOR COMPARISONS INDEX HUB */}
          {currentPage === 'compare-index' && (
            <motion.div
              key="compare-index"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <CompetitorIndexView
                setCurrentPage={setCurrentPage}
                setActiveCompareSlug={setActiveCompareSlug}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
              />
            </motion.div>
          )}

          {/* COMPETITOR COMPARISON DETAIL VIEW */}
          {currentPage === 'compare-detail' && activeCompareSlug && (
            <motion.div
              key={`compare-${activeCompareSlug}`}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <CompetitorComparisonView
                comparisonSlug={activeCompareSlug}
                setCurrentPage={setCurrentPage}
                setActiveCompareSlug={setActiveCompareSlug}
                onOpenOnboarding={() => handleOpenOnboarding(null)}
              />
            </motion.div>
          )}

          {/* 404 NOT FOUND ERROR VIEW */}
          {currentPage === '404' && (
            <motion.div
              key="404"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3 }}
            >
              <NotFoundView
                setCurrentPage={setCurrentPage}
                onOpenOnboarding={handleGetFreeStrategy}
                onNavigateToLocation={(path) => {
                  const parts = path.replace(/^\/locations\/?/, '').split('/').filter(Boolean);
                  if (parts.length === 0) {
                    setCurrentPage('locations-index');
                  } else if (parts.length === 1) {
                    setActiveStateSlug(parts[0]);
                    setCurrentPage('locations-state');
                  } else if (parts.length >= 2) {
                    setActiveStateSlug(parts[0]);
                    setActiveCitySlug(parts[1]);
                    setCurrentPage('locations-district');
                  }
                  if (typeof window !== 'undefined') {
                    window.history.pushState(null, '', path);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
              />
            </motion.div>
          )}

        </AnimatePresence>
        </Suspense>
      </main>

      {/* Persistent Footer */}
      <Footer setCurrentPage={setCurrentPage} />

      {/* Shared Onboarding Wizard Modal - Only loaded when triggered */}
      {isWizardOpen && (
        <Suspense fallback={null}>
          <OnboardingWizard
            isOpen={isWizardOpen}
            onClose={() => setIsWizardOpen(false)}
            preselectedPlan={preselectedPlan}
            onLeadSubmitted={handleLeadSubmitted}
          />
        </Suspense>
      )}

      {/* WebMCP (Web Model Context Protocol) AI Agent Consent Modal */}
      <WebMcpConsentModal
        isOpen={isMcpConsentOpen}
        tool={activeMcpTool}
        params={activeMcpParams}
        isExecuting={isMcpExecuting}
        onApprove={handleApproveMcpAction}
        onDecline={() => setIsMcpConsentOpen(false)}
      />
    </div>
  );
}

// Data files are loaded directly (relative paths), so the site runs as plain
// static files on any web server, at a domain root or in a subfolder.
const projectsUrl = 'projects.json';
const sortUrl = 'sort.json';
// featured.json: the handful of projects the maintainers highlight. They get their own
// first tab here, and ergoplatform.org lists them on its "Popular services" page.
const featuredUrl = 'featured.json';
const FEATURED = 'Featured';
let featuredProjects = [];

// Global state variables
let allProjects = [];
let customCategoryOrder = [];
let activeCategory = null;
let duplicateNames = new Set();

const evidenceScopes = {
    documentation: 'Documentation',
    deployment: 'Deployment',
    release: 'Release'
};
const evidenceStatuses = {
    published: 'Published',
    'public-beta': 'Public beta',
    experimental: 'Experimental',
    paused: 'Paused',
    retired: 'Retired'
};
const evidenceNetworks = {
    mainnet: 'Mainnet',
    testnet: 'Testnet',
    'not-applicable': 'Not applicable',
    unknown: 'Not recorded'
};

function projectNameKey(project) {
    return String(project.name || '').trim().toLowerCase();
}

function webUrl(value, httpsOnly = false) {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        if (!url.hostname || url.username || url.password) return null;
        if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) return null;
        return url;
    } catch {
        return null;
    }
}

function duplicateLocation(project) {
    const website = webUrl(project.websiteLink);
    const repo = webUrl(project.githubLink) || webUrl(project.githubLink2);
    if (!website) return repo ? repo.hostname + repo.pathname.replace(/\/$/, '') : 'No website listed';
    const sharedDomain = allProjects.some(other =>
        other !== project && projectNameKey(other) === projectNameKey(project) &&
        webUrl(other.websiteLink)?.hostname === website.hostname);
    if (!sharedDomain) return website.hostname;
    const location = website.hostname + website.pathname.replace(/\/$/, '');
    return repo ? location + ' · ' + repo.hostname + repo.pathname.replace(/\/$/, '') : location;
}

// Metadata is optional. A status describes its evidence scope, not overall safety or uptime.
function readEvidence(project) {
    const evidence = project.evidence;
    if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return null;
    const { scope, network, status, source, checkedAt, note } = evidence;
    if (typeof scope !== 'string' || typeof network !== 'string' || typeof status !== 'string' ||
        !Object.hasOwn(evidenceScopes, scope) ||
        !Object.hasOwn(evidenceStatuses, status) ||
        !Object.hasOwn(evidenceNetworks, network) ||
        !webUrl(source, true) ||
        typeof checkedAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(checkedAt)) return null;
    const date = new Date(checkedAt + 'T00:00:00Z');
    const today = new Date().toISOString().slice(0, 10);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== checkedAt ||
        checkedAt > today) return null;
    if (scope === 'documentation' && (status !== 'published' || network !== 'not-applicable')) return null;
    if (scope === 'release' && (status !== 'published' || network !== 'unknown')) return null;
    if (scope === 'deployment' && (status === 'published' || !['mainnet', 'testnet'].includes(network))) return null;
    return { scope, network, status, source, checkedAt, note: typeof note === 'string' ? note.trim() : '' };
}

// Theme Switcher Logic
const themeToggle = document.getElementById('themeToggle');
const currentTheme = localStorage.getItem('theme') || 'light';

if (currentTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    themeToggle.textContent = '☀️';
}

themeToggle.addEventListener('click', () => {
    let theme = document.documentElement.getAttribute('data-theme');

    if (theme === 'dark') {
        document.documentElement.removeAttribute('data-theme');
        localStorage.setItem('theme', 'light');
        themeToggle.textContent = '🌙';
    } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem('theme', 'dark');
        themeToggle.textContent = '☀️';
    }

    updateThemeIcons();
});

function updateThemeIcons() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    document.querySelectorAll('.theme-icon').forEach(icon => {
        const type = icon.dataset.icon;

        icon.src = isDark
            ? `logo/app/${type}white.png`
            : `logo/app/${type}black.png`;
    });
}

async function fetchProjects() {
    const loadingEl = document.getElementById('loading');

    try {
        const fetchJson = async url => {
            const response = await fetch(url + '?t=' + Date.now(), {
                cache: 'no-store'
            });

            if (!response.ok) {
                throw new Error(`Failed to fetch ${url}`);
            }

            return response.json();
        };

        const [projectsData, sortData, featuredData] = await Promise.all([
            fetchJson(projectsUrl),
            fetchJson(sortUrl),
            fetchJson(featuredUrl).catch(() => [])   // the site works without the file
        ]);

        const projects = Array.isArray(projectsData)
            ? projectsData
            : (projectsData.projects || []);

        // Sort projects alphabetically by name
        projects.sort((a, b) => {
            const nameA = (a.name || '').trim().toLowerCase();
            const nameB = (b.name || '').trim().toLowerCase();
            return nameA.localeCompare(nameB);
        });

        allProjects = projects.filter(project => project.publish !== false);
        const counts = new Map();
        allProjects.forEach(project => {
            const name = projectNameKey(project);
            counts.set(name, (counts.get(name) || 0) + 1);
        });
        duplicateNames = new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
        customCategoryOrder = Array.isArray(sortData) ? sortData : [];

        // An entry of featured.json is a project name, or { "name", "websiteLink" } when
        // two projects share a name. Kept in the order of that file.
        featuredProjects = (Array.isArray(featuredData) ? featuredData : [])
            .map(entry => {
                const want = typeof entry === 'string' ? { name: entry } : (entry || {});
                const name = String(want.name || '').trim().toLowerCase();
                return allProjects.find(project =>
                    (project.name || '').trim().toLowerCase() === name &&
                    project.category !== 'Archive' &&
                    (!want.websiteLink || project.websiteLink === want.websiteLink));
            })
            .filter((project, index, list) => project && list.indexOf(project) === index);

        displayUI();
        loadingEl.style.display = 'none';
    } catch (error) {
        console.error(error);
        loadingEl.textContent = 'Could not load projects. Please try again later.';
        loadingEl.className = 'error';
    }
}

function displayUI() {
    const filterBar = document.getElementById('filterBar');
    filterBar.style.display = 'flex';

    const availableCategories = [...new Set(allProjects.map(
        project => project.category || 'Uncategorized'
    ))];

    // Only display categories that exist in sort.json
    const categories = availableCategories
        .filter(category => customCategoryOrder.includes(category))
        .sort((a, b) => {
            const indexA = customCategoryOrder.indexOf(a);
            const indexB = customCategoryOrder.indexOf(b);

            return indexA - indexB;
        });

    if (featuredProjects.length > 0) {
        categories.unshift(FEATURED);
    }

    activeCategory = categories.length > 0 ? categories[0] : null;

    filterBar.innerHTML = '';

    if (categories.length === 0) {
        filterBar.innerHTML = '<div class="loading">No categories configured to display.</div>';
        document.getElementById('grid').innerHTML = '';
        return;
    }

    categories.forEach(category => {
        const btn = document.createElement('button');

        btn.className = 'filter-btn';
        btn.textContent = category;
        btn.dataset.category = category;

        if (category === activeCategory) {
            btn.classList.add('active');
        }

        btn.addEventListener('click', () => {
            document.querySelectorAll('.filter-btn').forEach(button => {
                button.classList.remove('active');
            });

            btn.classList.add('active');
            activeCategory = category;

            // Clear search when switching categories
            document.getElementById('searchInput').value = '';
            renderProjects(allProjects, activeCategory);
        });

        filterBar.appendChild(btn);
    });

    if (activeCategory) {
        renderProjects(allProjects, activeCategory);
    }

    // Search input listener
    const searchInput = document.getElementById('searchInput');

    searchInput.oninput = event => {
        const query = event.target.value.toLowerCase().trim();
        handleSearch(query);
    };

    // The search box sits in the hero, so jump down to the results on Enter
    searchInput.onkeydown = event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            searchInput.blur();
            document.getElementById('projects').scrollIntoView({ behavior: 'smooth' });
        }
    };
}

function handleSearch(query) {
    const gridEl = document.getElementById('grid');
    gridEl.innerHTML = '';

    if (!query) {
        // Restore the active category and its visual selection.
        document.querySelectorAll('.filter-btn').forEach(button => {
            button.classList.toggle('active', button.dataset.category === activeCategory);
        });
        renderProjects(allProjects, activeCategory);
        return;
    }

    // Remove active category when searching
    document.querySelectorAll('.filter-btn').forEach(button => {
        button.classList.remove('active');
    });

    // Search across ALL projects
    const matchedProjects = allProjects.filter(project => {
        const name = (project.name || '').toLowerCase();
        const description = (project.description || '').toLowerCase();

        return name.includes(query) || description.includes(query);
    });

    if (matchedProjects.length === 0) {
        gridEl.innerHTML = '<div class="loading">No matching projects found.</div>';
        return;
    }

    matchedProjects.forEach(project => {
        createCard(project, gridEl);
    });
}

function renderProjects(projects, selectedCategory) {
    const gridEl = document.getElementById('grid');
    gridEl.innerHTML = '';

    const filteredProjects = selectedCategory === FEATURED
        ? featuredProjects
        : projects.filter(
            project => (project.category || 'Uncategorized') === selectedCategory
        );

    filteredProjects.forEach(project => {
        createCard(project, gridEl);
    });
}

function createCard(project, container) {
    const card = document.createElement('div');
    card.className = 'card';

    // Header: Logo + Project Name
    const cardHeader = document.createElement('div');
    cardHeader.className = 'card-header';

    // Project Logo
    const logo = document.createElement('img');
    logo.className = 'project-logo';

    if (project.logo) {
        logo.src = project.logo;
        logo.alt = `${project.name || 'Project'} logo`;

        // Fallback if project logo fails to load
        logo.onerror = () => {
            logo.src = 'logo/app/logo.svg';
            logo.alt = 'ErgoLand logo';
        };
    } else {
        logo.src = 'logo/app/logo.svg';
        logo.alt = 'ErgoLand logo';
    }

    // Project Info
    const projectInfo = document.createElement('div');
    projectInfo.className = 'project-info';

    // Project Name
    const title = document.createElement('h3');
    title.textContent = (project.name || '').trim();

    projectInfo.appendChild(title);

    const category = document.createElement('span');
    category.className = 'card-category';
    category.textContent = project.category || 'Uncategorized';
    projectInfo.appendChild(category);

    if (duplicateNames.has(projectNameKey(project))) {
        const location = document.createElement('span');
        location.className = 'card-location';
        location.textContent = duplicateLocation(project);
        projectInfo.appendChild(location);
    }

    if (featuredProjects.includes(project)) {
        card.classList.add('featured');
        const badge = document.createElement('span');
        badge.className = 'featured-badge';
        badge.textContent = '★ Featured';
        projectInfo.appendChild(badge);
    }
    cardHeader.appendChild(logo);
    cardHeader.appendChild(projectInfo);

    // Description
    const description = document.createElement('p');
    description.className = 'description';
    description.textContent = project.description || 'No description available';

    const evidence = readEvidence(project);
    const evidenceBlock = document.createElement('div');
    evidenceBlock.className = 'card-evidence';
    if (evidence) {
        const label = document.createElement('p');
        label.className = 'evidence-label';
        label.textContent = evidenceScopes[evidence.scope] + ' · ' + evidenceStatuses[evidence.status];
        if (evidence.network !== 'not-applicable') {
            label.textContent += ' · Network: ' + evidenceNetworks[evidence.network];
        }
        evidenceBlock.appendChild(label);

        if (evidence.note) {
            const note = document.createElement('p');
            note.textContent = evidence.note;
            evidenceBlock.appendChild(note);
        }
        const sourceLabel = document.createElement('p');
        const source = document.createElement('a');
        source.href = webUrl(evidence.source, true).href;
        source.target = '_blank';
        source.rel = 'noopener noreferrer';
        source.textContent = 'Source';
        sourceLabel.appendChild(source);
        sourceLabel.append(' checked ' + evidence.checkedAt + '. Not a safety or availability assessment.');
        evidenceBlock.appendChild(sourceLabel);
    } else {
        const unknown = document.createElement('p');
        unknown.textContent = 'Current status not recorded';
        evidenceBlock.appendChild(unknown);
    }

    // Action Links
    const actions = document.createElement('div');
    actions.className = 'card-actions';

    // Website — FIRST
    if (project.websiteLink) {
        const websiteLink = document.createElement('a');

        websiteLink.href = project.websiteLink;
        websiteLink.target = '_blank';
        websiteLink.rel = 'noopener noreferrer';
        websiteLink.className = 'icon-link';

        websiteLink.setAttribute(
            'aria-label',
            `Visit ${project.name} website`
        );

        websiteLink.innerHTML = `
            <img
                class="theme-icon"
                data-icon="globe"
                src="logo/app/globeblack.png"
                alt="Website"
            >
        `;

        actions.appendChild(websiteLink);
    }

    // GitHub — SECOND
    if (project.githubLink) {
        const githubLink = document.createElement('a');

        githubLink.href = project.githubLink;
        githubLink.target = '_blank';
        githubLink.rel = 'noopener noreferrer';
        githubLink.className = 'icon-link';

        githubLink.setAttribute(
            'aria-label',
            `View ${project.name} on GitHub`
        );

        githubLink.innerHTML = `
            <img
                class="theme-icon"
                data-icon="github"
                src="logo/app/githubblack.png"
                alt="GitHub"
            >
        `;

        actions.appendChild(githubLink);
    }

    // GitHub Link 2 — THIRD
    if (project.githubLink2) {
        const githubLink2 = document.createElement('a');

        githubLink2.href = project.githubLink2;
        githubLink2.target = '_blank';
        githubLink2.rel = 'noopener noreferrer';
        githubLink2.className = 'icon-link';

        githubLink2.setAttribute(
            'aria-label',
            `View ${project.name} on GitHub (additional repository)`
        );

        githubLink2.innerHTML = `
            <img
                class="theme-icon"
                data-icon="github"
                src="logo/app/githubblack.png"
                alt="GitHub"
            >
        `;

        actions.appendChild(githubLink2);
    }

    // Assemble Card
    card.appendChild(cardHeader);
    card.appendChild(description);
    card.appendChild(evidenceBlock);

    if (actions.children.length > 0) {
        card.appendChild(actions);
    }

    container.appendChild(card);
    
    updateThemeIcons();
}

// ---------- Add your dApp page ----------

// Show the categories from sort.json, so the guide never goes out of date
async function renderCategoryList() {
    const listEl = document.getElementById('categoryList');

    try {
        const response = await fetch(sortUrl + '?t=' + Date.now(), { cache: 'no-store' });

        if (!response.ok) {
            throw new Error('Failed to fetch categories');
        }

        const categories = await response.json();
        listEl.innerHTML = '';

        categories.forEach(category => {
            const chip = document.createElement('code');
            chip.className = 'category-chip';
            chip.textContent = category;
            listEl.appendChild(chip);
        });
    } catch (error) {
        console.error(error);
    }
}

// "Copy" buttons next to code blocks
function setupCopyButtons() {
    document.querySelectorAll('[data-copy-target]').forEach(button => {
        button.addEventListener('click', async () => {
            const source = document.getElementById(button.dataset.copyTarget);
            const original = button.textContent;

            try {
                await navigator.clipboard.writeText(source.textContent);
                button.textContent = 'Copied!';
            } catch (error) {
                button.textContent = 'Select & copy manually';
            }

            setTimeout(() => {
                button.textContent = original;
            }, 1800);
        });
    });
}

// ---------- Start ----------

if (document.getElementById('grid')) {
    fetchProjects();
}

if (document.getElementById('categoryList')) {
    renderCategoryList();
}

setupCopyButtons();

document.addEventListener('DOMContentLoaded', function () {
    // Respect reduced-motion: keep preview clips on their poster frame
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.querySelectorAll('video[autoplay]').forEach(function (v) { v.removeAttribute('autoplay'); v.pause(); });
    }

    // Experience accordion
    document.querySelectorAll('.work-list .work-item').forEach(function (item) {
        var header = item.querySelector('.work-item-header');
        header.addEventListener('click', function () {
            var open = item.classList.toggle('active');
            header.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
    });

    // Command menu (Cmd/Ctrl + J)
    var commandMenu = document.getElementById('command-menu');
    if (!commandMenu) return;
    var backdrop = document.getElementById('command-backdrop');
    var searchInput = commandMenu.querySelector('input');
    var menuItems = commandMenu.querySelectorAll('.menu-item');

    function openMenu() {
        commandMenu.classList.remove('hidden');
        if (backdrop) backdrop.classList.remove('hidden');
        searchInput.value = '';
        filter('');
        searchInput.focus();
    }
    function closeMenu() {
        commandMenu.classList.add('hidden');
        if (backdrop) backdrop.classList.add('hidden');
    }
    function filter(q) {
        q = q.toLowerCase();
        commandMenu.querySelectorAll('.menu-section').forEach(function (section) {
            var any = false;
            section.querySelectorAll('.menu-item').forEach(function (item) {
                var match = item.textContent.toLowerCase().indexOf(q) !== -1;
                item.style.display = match ? '' : 'none';
                if (match) any = true;
            });
            section.style.display = any ? '' : 'none';
        });
    }

    document.addEventListener('keydown', function (e) {
        if (e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            commandMenu.classList.contains('hidden') ? openMenu() : closeMenu();
        } else if (e.key === 'Escape') {
            closeMenu();
        }
    });
    commandMenu.querySelector('.close-button').addEventListener('click', closeMenu);
    if (backdrop) backdrop.addEventListener('click', closeMenu);

    menuItems.forEach(function (item) {
        item.addEventListener('click', function (e) {
            var action = this.dataset.action;
            if (action === 'print') {
                e.preventDefault();
                closeMenu();
                window.print();
                return;
            }
            if (action === 'theme') {
                e.preventDefault();
                var toggle = document.querySelector('.theme-toggle');
                if (toggle) toggle.click();
            }
            closeMenu();
        });
    });

    searchInput.addEventListener('input', function () { filter(this.value); });
});

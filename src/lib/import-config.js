'use strict';
/**
 * Importação seletiva de configuração (v0.10.0): a pessoa marca o que
 * quer importar (aba por aba, álbum por álbum) e, quando já existe
 * algo com o mesmo nome (ex.: "Adoradores 4"), escolhe manter o meu,
 * importar como cópia ou substituir. Nada é apagado sem escolha.
 */
(function (root) {
  const norm = (name) => String(name || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const clone = (obj) => JSON.parse(JSON.stringify(obj));

  function reid(node, uid) {
    if (!node || typeof node !== 'object') return node;
    if (node.id) node.id = uid();
    for (const key of ['items', 'groups']) {
      if (Array.isArray(node[key])) node[key].forEach((child) => reid(child, uid));
    }
    return node;
  }

  // Plano para a tela de seleção: cada aba/álbum importado e se já
  // existe um com o mesmo nome aqui.
  function planImport(current, imported) {
    const currentTabs = (current && current.tabs) || [];
    return ((imported && imported.tabs) || []).map((tab, tabIndex) => {
      const existingTab = currentTabs.find((t) => norm(t.name) === norm(tab.name));
      return {
        tabIndex,
        name: tab.name,
        duplicate: !!existingTab,
        groups: (tab.groups || []).map((group, groupIndex) => ({
          groupIndex,
          name: group.name,
          duplicate: !!(existingTab &&
            (existingTab.groups || []).some((g) => norm(g.name) === norm(group.name))),
        })),
      };
    });
  }

  /**
   * selections: [{ tabIndex, include, action, groups:
   *   [{ groupIndex, include, action }] }]
   * action (só quando duplicado): 'keep' (manter o meu),
   * 'copy' (importar como cópia) ou 'replace' (substituir).
   * Devolve uma biblioteca nova; a atual não é alterada.
   */
  function applyImport(current, imported, selections, uid) {
    const library = clone(current);
    if (!Array.isArray(library.tabs)) library.tabs = [];
    const importedTabs = (imported && imported.tabs) || [];
    for (const sel of selections || []) {
      if (!sel.include) continue;
      const srcTab = importedTabs[sel.tabIndex];
      if (!srcTab) continue;
      const chosenGroups = (srcTab.groups || []).filter((g, gi) => {
        const gsel = (sel.groups || []).find((x) => x.groupIndex === gi);
        return !gsel || gsel.include;
      });
      const existingTab = library.tabs.find((t) => norm(t.name) === norm(srcTab.name));
      let destTab;
      if (existingTab && sel.action === 'replace') {
        destTab = existingTab;
        destTab.items = clone(srcTab.items || []);
        destTab.groups = [];
      } else if (existingTab && sel.action !== 'copy') {
        destTab = existingTab; // manter o meu: soma dentro da aba existente
        for (const item of clone(srcTab.items || [])) destTab.items.push(reid(item, uid));
      } else {
        destTab = clone(srcTab);
        destTab.items = (destTab.items || []).map((item) => reid(item, uid));
        destTab.groups = [];
        destTab.id = uid();
        if (existingTab) destTab.name = srcTab.name + ' (cópia)';
        library.tabs.push(destTab);
      }
      for (const srcGroup of chosenGroups) {
        const gi = (srcTab.groups || []).indexOf(srcGroup);
        const gsel = (sel.groups || []).find((x) => x.groupIndex === gi) || {};
        const existingGroup = (destTab.groups || [])
          .find((g) => norm(g.name) === norm(srcGroup.name));
        if (existingGroup && gsel.action === 'keep') continue; // manter o meu
        const group = reid(clone(srcGroup), uid);
        if (existingGroup && gsel.action === 'replace') {
          destTab.groups[destTab.groups.indexOf(existingGroup)] = group;
        } else {
          if (existingGroup) group.name = srcGroup.name + ' (cópia)';
          destTab.groups.push(group);
        }
      }
    }
    return library;
  }

  const api = { planImport, applyImport, normName: norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorImport = api;
})(typeof window !== 'undefined' ? window : null);

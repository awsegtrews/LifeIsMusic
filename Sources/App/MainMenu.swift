import AppKit

@MainActor
enum MainMenu {
    static func make() -> NSMenu {
        let menu = NSMenu()
        add(to: menu, "LifeIsMusic", [
            item("About LifeIsMusic", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Settings…", #selector(AppDelegate.openSettings), ","),
            .separator(),
            item("Hide LifeIsMusic", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Quit LifeIsMusic", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add(to: menu, "File", [
            item("Add Music…", #selector(AppDelegate.addMusic), "o"),
            .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        add(to: menu, "Edit", [
            item("Undo", Selector(("undo:")), "z"),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            item("Find", #selector(AppDelegate.find), "f"),
        ])
        add(to: menu, "Controls", [
            item("Play or Pause", #selector(AppDelegate.togglePlay), "p"),
            item("Next", #selector(AppDelegate.playNext), arrow(NSRightArrowFunctionKey)),
            item("Previous", #selector(AppDelegate.playPrevious), arrow(NSLeftArrowFunctionKey)),
        ])
        add(to: menu, "Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        return menu
    }

    private static func add(to menu: NSMenu, _ title: String, _ items: [NSMenuItem]) {
        let submenu = NSMenu(title: localized(title))
        items.forEach(submenu.addItem)
        let holder = NSMenuItem()
        holder.submenu = submenu
        menu.addItem(holder)
    }

    private static func item(
        _ title: String, _ action: Selector, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command
    ) -> NSMenuItem {
        let item = NSMenuItem(title: localized(title), action: action, keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        return item
    }

    private static func arrow(_ code: Int) -> String {
        String(UnicodeScalar(code)!)
    }
}

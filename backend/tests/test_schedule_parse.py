from app.files.parse_schedule import drafts_from_cells, parse_free_text


def test_room_on_the_same_line_is_stored_as_the_location() -> None:
    drafts = parse_free_text("高等数学 2026年12月20日 09:00-11:00 考场：教三楼301", "course")
    assert len(drafts) == 1
    draft = drafts[0]
    assert draft.title == "高等数学"
    assert draft.event_type == "exam"
    assert draft.event_date is not None
    assert draft.event_date.isoformat() == "2026-12-20"
    assert draft.start_time == "09:00"
    assert draft.end_time == "11:00"
    assert draft.location == "教三楼301"
    assert "教三楼" not in draft.title


def test_unlabeled_room_is_not_left_in_the_title() -> None:
    drafts = parse_free_text("大学物理 2026-12-21 14:00-16:00 A301", "exam")
    assert len(drafts) == 1
    draft = drafts[0]
    assert draft.title == "大学物理"
    assert draft.location == "A301"
    assert draft.start_time == "14:00"
    assert draft.end_time == "16:00"


def test_columns_pair_each_time_and_room_with_its_subject() -> None:
    text = "\n".join(
        [
            "考试安排",
            "课程",
            "高等数学",
            "大学物理",
            "考试时间",
            "2026年12月20日 09:00-11:00",
            "2026年12月21日 14:00-16:00",
            "考场",
            "教三楼301",
            "B202",
        ]
    )
    drafts = parse_free_text(text, "course")
    rows = {draft.title: draft for draft in drafts}
    assert set(rows) == {"高等数学", "大学物理"}
    assert rows["高等数学"].start_time == "09:00"
    assert rows["高等数学"].end_time == "11:00"
    assert rows["高等数学"].location == "教三楼301"
    assert rows["高等数学"].event_date is not None
    assert rows["高等数学"].event_date.isoformat() == "2026-12-20"
    assert rows["大学物理"].start_time == "14:00"
    assert rows["大学物理"].location == "B202"
    assert rows["大学物理"].event_date is not None
    assert rows["大学物理"].event_date.isoformat() == "2026-12-21"


def test_header_row_pairs_subjects_with_the_cells_beneath() -> None:
    text = "\n".join(
        [
            "课程 日期 时间 考场",
            "线性代数 2026年12月22日 09:00-11:00 理科楼101",
            "概率论 12月23日 10:00-12:00 C303",
        ]
    )
    drafts = parse_free_text(text, "course")
    rows = {draft.title: draft for draft in drafts}
    assert rows["线性代数"].location == "理科楼101"
    assert rows["线性代数"].start_time == "09:00"
    assert rows["线性代数"].event_date is not None
    assert rows["线性代数"].event_date.isoformat() == "2026-12-22"
    assert rows["概率论"].location == "C303"
    assert rows["概率论"].event_date is None
    assert rows["概率论"].date_text == "12月23日"


def test_time_and_credit_fragments_do_not_become_subjects() -> None:
    drafts = parse_free_text(
        "\n".join(
            [
                "2026-12-31(17周 星期四)10:20-12:00",
                "2.0 专业课程/专业选修课",
                "[SAI02001]概率统计与随机过程",
            ]
        ),
        "course",
    )
    assert [draft.title for draft in drafts] == ["[SAI02001]概率统计与随机过程"]
    assert drafts[0].start_time is None
    assert drafts[0].location is None


def test_cells_in_one_visual_row_fill_the_subject() -> None:
    header_y = 0.90
    first_y = 0.78
    second_y = 0.66
    headers = [
        ("考试轮次名称", 0.02),
        ("课程", 0.18),
        ("学分", 0.40),
        ("类别", 0.50),
        ("考核方式", 0.64),
        ("考试时间", 0.76),
        ("考试地点", 0.90),
    ]
    cells: list[tuple[str, float, float, float, float]] = [
        (text, x, header_y, 0.08, 0.03) for text, x in headers
    ]
    first = [
        ("期末考试（17-18周）", 0.02),
        ("[SAI02001]概率统计与随机过程", 0.18),
        ("3.0", 0.40),
        ("专业课程/专业基础课", 0.50),
        ("考试", 0.64),
        ("2026-12-30(17周 星期三)13:00-14:40", 0.76),
        ("本部", 0.88),
        ("教八楼", 0.93),
        ("101", 0.97),
    ]
    second = [
        ("期末考试（17-18周）", 0.02),
        ("[SAI02002]离散数学", 0.18),
        ("3.0", 0.40),
        ("专业课程/专业选修课", 0.50),
        ("考试", 0.64),
        ("2026-12-31(17周 星期四)10:20-12:00", 0.76),
        ("本部 教九楼 九 502", 0.90),
    ]
    cells.extend((text, x, first_y, 0.06, 0.03) for text, x in first)
    cells.extend((text, x, second_y, 0.08, 0.03) for text, x in second)
    drafts = drafts_from_cells(cells, "course")
    rows = {draft.title: draft for draft in drafts}
    assert set(rows) == {"[SAI02001]概率统计与随机过程", "[SAI02002]离散数学"}
    stats = rows["[SAI02001]概率统计与随机过程"]
    assert stats.event_date is not None
    assert stats.event_date.isoformat() == "2026-12-30"
    assert stats.start_time == "13:00"
    assert stats.end_time == "14:40"
    assert stats.location == "本部 教八楼 101"
    assert "17周" not in stats.title
    assert "3.0学分" in stats.excerpt
    assert "专业基础课" in stats.excerpt
    assert stats.event_type == "exam"
    discrete = rows["[SAI02002]离散数学"]
    assert discrete.start_time == "10:20"
    assert discrete.end_time == "12:00"
    assert discrete.location == "本部 教九楼 九 502"
    assert "3.0学分" in discrete.excerpt
    assert "选修" in discrete.excerpt


def test_uneven_columns_are_not_forced_together() -> None:
    text = "\n".join(
        [
            "课程",
            "高等数学",
            "大学物理",
            "考场",
            "A301",
        ]
    )
    drafts = parse_free_text(text, "exam")
    titles = [draft.title for draft in drafts]
    assert "高等数学" in titles
    assert "大学物理" in titles
    assert all(draft.location is None for draft in drafts)
